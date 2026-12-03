// ===== useChat: вся логика ИИ-чата =====
// Вынесено из ChatModal.jsx. Здесь: сообщения, отправка (askAssistant),
// обработка metadata-заявок (handleOrderConfirm), детерминированный fallback,
// ручная покупка из карточки (confirmTrade), подбор карточек (handleSelectStock).
// Компонент ChatModal остаётся только рендером.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useUserStore } from '../store/userStore';
import { askAssistant, isAiConfigured } from '../services/ai';
import { openSandboxAccount, prepareBrokerOrder, confirmPreparedOrder, cancelPreparedOrder } from '../services/invest';
import { useQuotes } from './useQuotes';
import { SUGGEST_TICKERS, CHOICE_PHRASES, toStockCard } from '../data/chatCards';

// Уникальный id сообщений (Date.now() может совпасть при пакетной вставке).
let __msgSeq = 0;
const nextMsgId = () => `${Date.now()}-${__msgSeq++}`;

const WANTS_STOCKS_RE = /куп|рубл|акци|вложить|лот/i;

// Приветствие — часть продукта, а не заглушка. В реальном режиме сразу
// проговариваем, что сделки через T-Start отключены.
const CHAT_GREETING = 'Привет! Я **Ти-Стартик** — помощник по инвестициям и приложению T-Start. Помогу разобраться с акциями, рисками и тем, где что находится. Спроси, например: «Расскажи про SBER» или «Где посмотреть портфель?».';
const CHAT_GREETING_REAL = `${CHAT_GREETING} Сейчас открыт реальный счёт: сделки через T-Start отключены, я только объясняю данные.`;

export function useChat({ userData, executeTrade, onTrade, readOnly = false, trackEvent, open = true }) {
  // Единая точка сделки — App.tradeAction, который ходит в серверный /api/trade.
  // executeTrade оставлен для обратной совместимости (только покупка).
  const runTrade = onTrade || ((stock, qty = 1, side = 'buy') =>
    (side === 'sell' ? Promise.resolve({ ok: false, message: 'Продажа недоступна.' })
      : executeTrade?.(stock, stock?.price, qty)));
  const activeOutfit = useUserStore((s) => s.userData?.activeOutfit);
  const [messages, setMessages] = useState(() => [
    { id: 1, sender: 'ai', type: 'text', text: readOnly ? CHAT_GREETING_REAL : CHAT_GREETING },
  ]);
  const [isThinking, setIsThinking] = useState(false);
  // Защита от двойного клика по «Подтвердить»: id заявки уже в полёте.
  const confirmingRef = useRef(new Set());
  const [selectedStock, setSelectedStock] = useState(null);
  const [suggestedStocks, setSuggestedStocks] = useState([]);
  const [suggestActive, setSuggestActive] = useState(false);

  // Котировки для подборки — грузим ТОЛЬКО когда нужны (suggestActive).
  const { byTicker } = useQuotes(suggestActive ? SUGGEST_TICKERS : []);
  const stockCards = useMemo(
    () => SUGGEST_TICKERS.map((t) => toStockCard(byTicker[t])).filter((s) => s.price != null),
    [byTicker]
  );

  // При закрытии чата — сбрасываем подборку (и прекращаем лишние запросы котировок).
  const prevOpen = useRef(open);
  useEffect(() => {
    if (prevOpen.current && !open) setSuggestActive(false);
    prevOpen.current = open;
  }, [open]);

  const pushAiText = (text) =>
    setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'ai', type: 'text', text }]);

  // --- Детерминированный fallback (без AI или при сбое) ---
  const runFallback = (userText) => {
    const lower = userText.toLowerCase();
    setSuggestActive(true);
    setTimeout(() => {
      if (WANTS_STOCKS_RE.test(lower)) {
        pushAiText('Вот пара бумаг с реального рынка — можно посмотреть на параметры и риски. Детали ниже.');
        setTimeout(() => {
          setSuggestedStocks(stockCards);
          setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'ai', type: 'stocks' }]);
        }, 800);
      } else {
        pushAiText('Я помогаю разобраться с акциями и сделками в песочнице. Спроси что угодно — например, «что такое риск?» или «хочу взять SBER».');
      }
    }, 500);
  };

  // --- Отправка сообщения ---
  const sendMessage = async (rawText) => {
    const userText = String(rawText ?? '').trim();
    if (!userText || isThinking) return;

    const userMsg = { id: nextMsgId(), sender: 'user', type: 'text', text: userText };
    setMessages((prev) => [...prev, userMsg]);

    const wantsStocks = WANTS_STOCKS_RE.test(userText);
    if (wantsStocks) setSuggestActive(true);

    if (!isAiConfigured()) { runFallback(userText); return; }

    setIsThinking(true);
    try {
      const history = [...messages.filter((m) => m.type === 'text'), userMsg]
        .map((m) => ({ role: m.sender === 'user' ? 'user' : 'assistant', content: m.text }));

      const result = await askAssistant(history, {
        accountId: userData?.sandboxAccountId,
        balance: Number(userData?.balance) || 0,
      });

      if (result?.text) pushAiText(result.text);

      const orders = Array.isArray(result?.metadata) ? result.metadata : [];
      if (orders.length) {
        setMessages((prev) => [
          ...prev,
          ...orders.map((o) => ({ id: nextMsgId(), sender: 'ai', type: 'pendingConfirm', order: o })),
        ]);
      } else if (wantsStocks && stockCards.length) {
        setSuggestedStocks(stockCards);
        setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'ai', type: 'stocks' }]);
      }
    } catch (err) {
      console.warn('AI unavailable, fallback:', err.message);
      runFallback(userText);
    } finally {
      setIsThinking(false);
    }
  };

  // --- Выбор акции из подборки (карточка + предложение купить) ---
  const selectStock = (stock) => {
    setSelectedStock(stock);
    setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'user', type: 'text', text: `Расскажи про ${stock.ticker}` }]);

    setTimeout(() => {
      pushAiText(CHOICE_PHRASES[Math.floor(Math.random() * CHOICE_PHRASES.length)]);
      setTimeout(() => {
        setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'ai', type: 'detail', stock }]);
      }, 700);
      setTimeout(() => {
        setMessages((prev) => [...prev, { id: nextMsgId(), sender: 'ai', type: 'confirm', stock }]);
      }, 1800);
    }, 400);
  };

  // --- Ручная покупка из карточки (confirm) ---
  // Количество приходит из карточки; баланс проверяет сервер, не клиент.
  const confirmTrade = async (qty = null) => {
    if (readOnly) {
      pushAiText('В реальном режиме сделки через T-Start отключены. Переключись в песочницу, чтобы потренироваться.');
      return;
    }
    const stock = selectedStock;
    if (!stock) return;
    // Один лот — минимальная брокерская заявка. Некратное лоту количество
    // сервер теперь тоже отклоняет, поэтому шаг всегда равен лоту.
    const lot = Math.max(1, Math.floor(Number(stock.lot) || 1));
    const requested = qty == null ? lot : Math.max(lot, Math.floor(Number(qty) || lot));
    const count = Math.floor(requested / lot) * lot;
    setSelectedStock(null);

    // Если у пользователя есть брокерский счёт, сначала готовим заявку на бирже.
    // Так некратное лоту количество отклоняется ДО списания игровых денег.
    let brokerOrderId = null;
    let accountId = userData?.sandboxAccountId;
    if (accountId) {
      try {
        const prep = await prepareBrokerOrder(accountId, { ticker: stock.ticker, qty: count, direction: 'BUY' });
        brokerOrderId = prep?.orderId || null;
      } catch (e) {
        pushAiText(`**Сделка не прошла.** ${e.message}`);
        return;
      }
    }

    const res = await runTrade(stock, count, 'buy', brokerOrderId);
    if (res && res.ok === false) {
      if (brokerOrderId) {
        try { await cancelPreparedOrder(brokerOrderId); } catch { /* уже исполнена/отменена */ }
      }
      pushAiText(`**Сделка не прошла.** ${res.message}`);
      return;
    }
    trackEvent?.(`Сделка в песочнице ${stock.ticker} x${count}`);

    let note = '';
    if (brokerOrderId) {
      try {
        const r = await confirmPreparedOrder(accountId, brokerOrderId);
        note = r.executed
          ? ' Заявка исполнена в песочнице T-Invest.'
          : ' Брокерская заявка сохранена, но не исполнена. Автоматической отправки нет — повтори позже.';
      } catch (e) {
        note = ` Брокерская песочница не подтвердила заявку (${e.message}).`;
      }
    } else if (!accountId) {
      note = ' (брокерская песочница не подключена — сделка только в T-Start).';
    }
    const unit = Number(res?.price) || Number(stock.price) || 0;
    pushAiText(`Сделка совершена: ${count} шт. **${stock.ticker}** по ~${unit} ₽.${note}`);
  };

  // --- Подтверждение заявки из metadata (без требования регистрации) ---
  const confirmOrder = async (order) => {
    if (readOnly) {
      pushAiText('В реальном режиме заявки через T-Start не отправляются. Это read-only контур.');
      return;
    }
    if (!order?.id) return;
    // Двойной клик не должен повторять ни игровую, ни брокерскую операцию.
    if (confirmingRef.current.has(order.id)) return;
    confirmingRef.current.add(order.id);

    // Сервер уже подготовил заявку: quantity — штуки, кратны лоту MOEX.
    const shares = Math.max(1, Math.floor(Number(order.quantity) || Number(order.lots) || 1));
    const side = order.action === 'sell' ? 'sell' : 'buy';
    const estUnit = Number(order.price)
      || (order.estCost && shares ? Math.round(Number(order.estCost) / shares) : 0);

    try {
      // 1) Экономика игры — только СЕРВЕР. clientOrderId = id заявки, поэтому
      // повтор того же подтверждения не спишет деньги второй раз.
      const eco = await runTrade({ ticker: order.ticker, name: order.ticker, priceExact: estUnit }, shares, side, order.id);
      if (eco && eco.ok === false) {
        pushAiText(`Не вышло: заявку **${order.id}** не исполнил: ${eco.message}`);
        return;
      }
      trackEvent?.(`Сделка в песочнице ${order.ticker} x${shares}`);

      // 2) Подтверждаем ИМЕННО существующую заявку, а не создаём новую.
      let accountId = userData?.sandboxAccountId;
      if (!accountId) {
        try {
          accountId = await openSandboxAccount();
          useUserStore.getState().setSandboxAccountId(accountId);
        } catch (e) {
          pushAiText(`Сделка в T-Start прошла. Брокерская песочница недоступна (${e.message}).`);
          return;
        }
      }

      try {
        const r = await confirmPreparedOrder(accountId, order.id);
        if (r.executed) {
          pushAiText(`Заявка **${order.id}** исполнена: ${side === 'buy' ? 'куплено' : 'продано'} ${shares} шт. ${order.ticker}.`);
        } else if (r.outcomeUnknown) {
          pushAiText(`Заявку **${order.id}** брокер не подтвердил вовремя. Повторная отправка использует тот же ключ идемпотентности; автоматической очереди нет.`);
        } else {
          pushAiText(`Заявку **${order.id}** брокер отклонил (${r.reason || 'без причины'}). Сделка в T-Start уже проведена; повтори брокерскую операцию позже.`);
        }
      } catch (e) {
        pushAiText(`Сделка в T-Start прошла. Брокерская заявка не подтверждена (${e.message}); второй раз её не создаём.`);
      }
    } finally {
      confirmingRef.current.delete(order.id);
    }
  };

  const dismissOrder = (order) => {
    pushAiText(`Ок, заявку ${order?.ticker ? `по ${order.ticker} ` : ''}не отправляю. Если передумаешь — просто скажи.`);
  };

  const cancelStock = () => setSelectedStock(null);

  return {
    activeOutfit,
    messages,
    isThinking,
    selectedStock,
    suggestedStocks,
    stockCards,
    sendMessage,
    selectStock,
    confirmTrade,
    confirmOrder,
    dismissOrder,
    cancelStock,
  };
}
