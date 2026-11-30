// ===== useChat: вся логика ИИ-чата =====
// Вынесено из ChatModal.jsx. Здесь: сообщения, отправка (askAssistant),
// обработка metadata-заявок (handleOrderConfirm), детерминированный fallback,
// ручная покупка из карточки (confirmTrade), подбор карточек (handleSelectStock).
// Компонент ChatModal остаётся только рендером.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useUserStore } from '../store/userStore';
import { askAssistant, isAiConfigured } from '../services/ai';
import { tradeByTicker, openSandboxAccount } from '../services/invest';
import { useQuotes } from './useQuotes';
import { SUGGEST_TICKERS, CHOICE_PHRASES, toStockCard } from '../data/chatCards';

// Уникальный id сообщений (Date.now() может совпасть при пакетной вставке).
let __msgSeq = 0;
const nextMsgId = () => `${Date.now()}-${__msgSeq++}`;

const WANTS_STOCKS_RE = /куп|рубл|акци|вложить|лот/i;

export function useChat({ userData, executeTrade, onTrade, trackEvent, open = true }) {
  // Единая точка сделки — App.tradeAction, который ходит в серверный /api/trade.
  // executeTrade оставлен для обратной совместимости (только покупка).
  const runTrade = onTrade || ((stock, qty = 1, side = 'buy') =>
    (side === 'sell' ? Promise.resolve({ ok: false, message: 'Продажа недоступна.' })
      : executeTrade?.(stock, stock?.price, qty)));
  const activeOutfit = useUserStore((s) => s.userData?.activeOutfit);
  const [messages, setMessages] = useState([
    { id: 1, sender: 'ai', type: 'text', text: 'Привет! Я **Ти-Стартик**. Помогу разобраться с акциями и рисками. Спроси, например: «Расскажи про SBER» или «Хочу взять 1 лот GAZP».' },
  ]);
  const [isThinking, setIsThinking] = useState(false);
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
  const confirmTrade = async (qty = 1) => {
    const stock = selectedStock;
    if (!stock) return;
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    setSelectedStock(null);

    const res = await runTrade(stock, count, 'buy');
    if (res && res.ok === false) {
      pushAiText(`**Сделка не прошла.** ${res.message}`);
      return;
    }
    trackEvent?.(`Сделка в песочнице ${stock.ticker} x${count}`);

    let note = '';
    if (userData.sandboxAccountId) {
      try {
        // count — штуки: сервер сам пересчитает их в лоты по справочнику MOEX
        // (для бумаги с lot = 10 две штуки — меньше лота, заявка не создаётся).
        const r = await tradeByTicker(userData.sandboxAccountId, { ticker: stock.ticker, qty: count, direction: 'BUY', confirm: true });
        note = r.executed ? ' Заявка исполнена в песочнице T-Invest.' : ' Заявка сохранена и уйдёт, когда появится возможность.';
      } catch (e) {
        console.warn('sandbox order failed:', e.message);
        note = e.code === 'LOT_TOO_SMALL'
          ? ` В брокерскую песочницу заявка не ушла (${e.message})`
          : ' (песочница T-Invest недоступна, прогресс сохранён в T-Start).';
      }
    }
    const unit = Number(res?.price) || Number(stock.price) || 0;
    pushAiText(`✅ Сделка совершена: ${count} шт. **${stock.ticker}** по ~${unit} ₽.${note}`);
  };

  // --- Подтверждение заявки из metadata (без требования регистрации) ---
  const confirmOrder = async (order) => {
    if (!order) return;
    // Сервер уже подготовил заявку: id, лот и quantity — настоящие, из котировки MOEX.
    const shares = Math.max(1, Math.floor(Number(order.quantity) || Number(order.lots) || 1));
    const side = order.action === 'sell' ? 'sell' : 'buy';
    const estUnit = Number(order.price)
      || (order.estCost && shares ? Math.round(Number(order.estCost) / shares) : 0);

    // 1) Экономика игры — только СЕРВЕР: он проверяет баланс/бумаги и пишет журнал.
    const eco = await runTrade({ ticker: order.ticker, name: order.ticker, priceExact: estUnit }, shares, side);
    if (eco && eco.ok === false) {
      pushAiText(`❌ Заявку **${order.id}** не исполнил: ${eco.message}`);
      return;
    }
    trackEvent?.(`Сделка в песочнице ${order.ticker} x${shares}`);

    // 2) Заявка в брокерской песочнице T-Invest — отдельный контур, на баланс игры не влияет.
    let accountId = userData?.sandboxAccountId;
    if (!accountId) {
      try {
        accountId = await openSandboxAccount();
        useUserStore.getState().setSandboxAccountId(accountId);
      } catch (e) {
        pushAiText(`✅ Сделка в T-Start прошла. Брокерская песочница недоступна (${e.message}).`);
        return;
      }
    }

    try {
      const r = await tradeByTicker(accountId, {
        ticker: order.ticker,
        lots: order.lots,
        direction: side === 'sell' ? 'SELL' : 'BUY',
        confirm: true,
      });
      if (r.executed) {
        pushAiText(`✅ Заявка **${order.id}** исполнена: ${side === 'buy' ? 'куплено' : 'продано'} ${shares} шт. ${order.ticker}.`);
      } else {
        pushAiText(`Заявку **${order.id}** сейчас выполнить не удалось, но она сохранена и уйдёт автоматически, когда появится возможность.`);
      }
    } catch (e) {
      pushAiText(`Не получилось отправить заявку (${e.message}). Она сохранена — повторим позже.`);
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
