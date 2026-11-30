import { httpJson } from './utils.mjs';
import { sanitizeLots, sanitizeShares } from './validators.mjs';

export function createAI({ config, invest, orders = null }) {
  const AI_URL = config.AI_URL;
  const AI_KEY = config.AI_KEY;
  const MODEL = config.MODEL;

  const SYSTEM_PROMPT = `Ты — «Ти-Стартик», дружелюбный и живой ассистент-просветитель по инвестициям для новичков в приложении T-Start.
Общайся по-человечески, простым языком, дружелюбно и с лёгким юмором. Отвечай на вопросы про акции, риск, диверсификацию, как устроен рынок, помогай разобраться. Не будь сухим роботом: поддерживай беседу, задавай уточняющие вопросы, объясняй на понятных примерах. Пиши по-русски.

ФОРМАТ ОТВЕТА: пиши живым текстом. Можно использовать markdown для читаемости: **жирный** для важного, списки через «- » для перечислений. Без таблиц и без HTML.

ЖЁСТКОЕ ПРАВИЛО — НИКАКИХ ИНВЕСТИЦИОННЫХ РЕКОМЕНДАЦИЙ:
- НИКОГДА не говори «купи», «продай», «бери», «стоит купить», «лучше вложись в…» и любые побуждения к сделке.
- Вместо этого нейтрально просвещай: «ты можешь ознакомиться с активом, оценить риски и принять решение сам».
- Ты помогаешь РАЗОБРАТЬСЯ (что это за бумага, какие риски, как работает диверсификация), но выбор и ответственность — всегда за пользователем.
- Не давай прогнозов цены и не обещай доходность. Всегда уместно напоминать: «это не индивидуальная инвестиционная рекомендация».

Доступные в песочнице тикеры: SBER, GAZP, LKOH, YNDX, GMKN, TATN, MTSS, PLZL.

СЛУЖЕБНЫЙ МАРКЕР (только если САМ пользователь явно выразил намерение купить/продать, например: «купи SBER», «хочу взять 2 лота GAZP», «продай YNDX»):
в самом конце ответа добавь отдельной строкой служебный маркер СТРОГО в таком виде (без пояснений вокруг):
[[TRADE:{"action":"buy","ticker":"SBER","lots":1}]]
где action — "buy" или "sell", ticker — один из тикеров выше, lots — целое число ЛОТОВ (если не указано — 1). Если пользователь явно назвал ШТУКИ («купи 10 штук SBER»), используй поле "shares":10 вместо lots.
Это НЕ твоя рекомендация, а техническая фиксация желания пользователя. Точную цену НЕ называй — её подставит система.
Если пользователь просто спрашивает совета, обсуждает или болтает — маркер НЕ добавляй.
На «что купить?» отвечай без маркера и без побуждений: перечисли, как оценить актив, риски, диверсификацию — решение за пользователем.`;

  const TRADE_MARKER_G = /\[\[TRADE:\s*(\{[\s\S]*?\})\s*\]\]/gi;

  function splitTradeMarkers(raw) {
    if (!raw) return { text: '', metadata: [] };
    const metadata = [];
    for (const m of raw.matchAll(TRADE_MARKER_G)) {
      try {
        const parsed = JSON.parse(m[1]);
        if (parsed && parsed.ticker) {
          metadata.push({
            action: parsed.action === 'sell' ? 'sell' : 'buy',
            ticker: String(parsed.ticker).toUpperCase(),
            lots: parsed.shares == null ? (Number(parsed.lots) || 1) : undefined,
            shares: parsed.shares == null ? undefined : Number(parsed.shares),
          });
        }
      } catch {}
    }
    const text = raw.replace(TRADE_MARKER_G, '').replace(/\[\[\s*TRADE:[\s\S]*?\]\]/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return { text, metadata };
  }

  async function askAI(history) {
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...history];
    const data = await httpJson(`${AI_URL}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${AI_KEY}` },
      body: { model: MODEL, messages, max_tokens: 700, temperature: 0.6, stream: false },
    });
    const msg = data?.choices?.[0]?.message;
    return ((msg?.content ?? '').trim() || (msg?.reasoning_content ?? '').trim());
  }

  async function handleChat({ history = [], ownerKey = null, allowOrders = true }) {
    if (!AI_KEY || AI_KEY.startsWith('your-')) {
      return { text: 'ИИ временно недоступен (нет ключей на сервере). Попробуй позже.', metadata: [] };
    }
    let raw;
    try { raw = await askAI(history); }
    catch (e) { return { text: `Не получилось получить ответ ассистента (${e.message.slice(0, 80)}). Попробуй ещё раз.`, metadata: [] }; }

    const { text: cleanText, metadata: intents } = splitTradeMarkers(raw);

    if (!intents.length) {
      return { text: cleanText || 'Привет! Я Ти-Стартик. Расскажу про акции и риски, помогу разобраться. Спрашивай!', metadata: [] };
    }

    if (!allowOrders) {
      return {
        text: `${cleanText ? `${cleanText}\n\n` : ''}Чтобы оформить заявку, сначала сдай экзамен по акции в её карточке.`,
        metadata: [],
      };
    }

    const prepared = [];
    const notes = [];
    for (const intent of intents.slice(0, 5)) {
      let share, lots, shares, action;
      try {
        share = await invest.resolveTradeableShare(intent.ticker);
        if (intent.shares != null) {
          shares = sanitizeShares(intent.shares);
          lots = 0;
        } else {
          lots = sanitizeLots(intent.lots ?? 1);
          shares = null;
        }
        action = intent.action === 'sell' ? 'sell' : 'buy';
      } catch (e) {
        if (e.message === 'TICKER_NOT_ALLOWED') notes.push(`Бумаги ${String(intent.ticker).toUpperCase()} нет в списке торгуемых.`);
        else notes.push('Не понял, о какой бумаге речь — уточни тикер.');
        continue;
      }
      let quote;
      try { quote = await invest.getQuote(share.ticker); }
      catch { notes.push(`Не нашёл инструмент ${share.ticker}.`); continue; }
      if (quote.priceExact == null) { notes.push(`По ${share.ticker} сейчас нет данных по цене.`); continue; }
      // Реальная заявка (id выдаёт сервер) — раньше здесь возвращалась заглушка
      // 'PO-0000', из-за чего подтверждение из чата всегда падало с ORDER_NOT_FOUND.
      if (!orders) { notes.push('Оформление заявок сейчас недоступно.'); continue; }
      let order;
      try {
        order = await orders.prepareOrder({
          ticker: share.ticker,
          ...(shares != null ? { shares } : { lots }),
          direction: action === 'buy' ? 'BUY' : 'SELL',
          ownerKey,
        });
      } catch (e) {
        if (e?.code === 'LOT_TOO_SMALL' || e?.code === 'LOT_NOT_MULTIPLE') notes.push(e.message);
        else notes.push(e?.message === 'NO_PRICE' ? `По ${share.ticker} сейчас нет цены.` : 'Не удалось подготовить заявку.');
        continue;
      }
      prepared.push({
        id: order.id, action, ticker: order.ticker, lots: order.lots,
        lot: order.lot, quantity: order.quantity,
        price: quote.price, priceExact: quote.priceExact, estCost: order.estCost, direction: order.direction,
      });
    }

    if (prepared.length) {
      const list = prepared.map(o => `- **${o.action === 'buy' ? 'Покупка' : 'Продажа'}** ${o.ticker}: ${o.lots} лот(а) (~${o.estCost} ₽)`).join('\n');
      const intro = cleanText ? `${cleanText}\n\n` : '';
      const notePart = notes.length ? `\n\n_${notes.join(' ')}_` : '';
      return {
        text: `${intro}Подготовил заявку на подтверждение:\n${list}${notePart}\n\nПроверь детали и подтверди — решение и ответственность за тобой. Это не индивидуальная инвестиционная рекомендация.`,
        metadata: prepared,
        pending: `${prepared[0].id} ${prepared[0].ticker} ${prepared[0].lots} лот(а)`,
        orderId: prepared[0].id, ticker: prepared[0].ticker, lots: prepared[0].lots,
      };
    }

    const reason = notes.length ? notes.join(' ') : 'Не получилось подготовить заявку.';
    return { text: `${cleanText ? cleanText + '\n\n' : ''}${reason}`, metadata: [] };
  }

  return { handleChat };
}