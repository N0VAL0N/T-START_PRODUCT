// Ручные подборки для фильтров маркета (MVP).
// Тикеры — публичные российские бумаги T-Invest (Мосбиржа).
// Можно расширять/заменять без изменения логики UI.

// «Для первого раза»: понятные бизнесы, которые подросток видит каждый день.
export const FIRST_TIME = [
  'SBER', 'SBERP', 'GAZP', 'LKOH', 'YNDX', 'MGNT', 'MTSS', 'TATN',
  'ROSN', 'NVTK', 'MOEX', 'VTBR', 'AFLT', 'MTS', 'PLZL', 'CHMF',
];

// «Крупные и надёжные» (условные «голубые фишки»).
export const BLUECHIP = [
  'SBER', 'SBERP', 'GAZP', 'LKOH', 'ROSN', 'NVTK', 'TATN', 'MOEX',
  'GMKN', 'NLMK', 'MTSS', 'PLZL', 'CHMF', 'ALRS', 'MGNT',
];

// Дивидендные (платят дивиденды) — упрощённая подборка.
export const DIVIDEND = [
  'SBERP', 'GAZP', 'TATN', 'MTSS', 'MGNT', 'LKOH', 'ROSN', 'NVTK',
  'MOEX', 'CHMF', 'NLMK', 'ALRS',
];

// Российские бумаги (рубль, Мосбиржа) — упрощённый список популярных.
export const RU_TICKERS = new Set([
  'SBER', 'SBERP', 'GAZP', 'LKOH', 'YNDX', 'MGNT', 'MTSS', 'TATN', 'ROSN',
  'NVTK', 'MOEX', 'VTBR', 'AFLT', 'PLZL', 'CHMF', 'GMKN', 'NLMK', 'ALRS',
  'MAGN', 'FIVE', 'OZON', 'T', 'POSI', 'VKCO', 'RUAL', 'SNGS', 'SNGSP',
  'PHOR', 'IRAO', 'FEES', 'HYDR', 'FLOT', 'UPRO', 'MSNG', 'RTKM', 'CBOM',
]);

// Секторы — «человеческие» названия + наборы тикеров + имя иконки lucide.
// Эмодзи не используем: на разных ОС они выглядят по-разному и ломают сетку.
export const SECTORS = [
  {
    id: 'banks', label: 'Банки и карты', icon: 'card',
    tickers: ['SBER', 'SBERP', 'VTBR', 'T', 'CBOM'],
  },
  {
    id: 'food', label: 'Еда и магазины', icon: 'cart',
    tickers: ['MGNT', 'MAGN', 'FIVE', 'LENT', 'BELU', 'CHER'],
  },
  {
    id: 'internet', label: 'Интернет и сервисы', icon: 'globe',
    tickers: ['YNDX', 'OZON', 'VKCO', 'POSI', 'T', 'MOEX'],
  },
  {
    id: 'oil', label: 'Нефть и газ', icon: 'fuel',
    tickers: ['GAZP', 'LKOH', 'ROSN', 'TATN', 'NVTK', 'SNGS', 'SNGSP'],
  },
];

export const sectorById = (id) => SECTORS.find((s) => s.id === id) || null;

// Короткие «подсказки кубика» для карточек «Для первого раза».
export const CUBE_HINTS = {
  SBER: 'Это Сбер. Самый большой банк страны. Карты, ипотека, вклады — его бизнес.',
  GAZP: 'Это Газпром. Газ, которым греют дома и заводы. Цена зависит от цен на газ.',
  LKOH: 'Это Лукойл. Нефть и заправки, которые ты видишь на дорогах.',
  YNDX: 'Это Яндекс. Поиск, карты и такси — сервисы, которыми ты пользуешься.',
  MGNT: 'Это Магнит. Магазины у дома. Растёт выручка — растёт бизнес.',
  MTSS: 'Это МТС. Мобильная связь и интернет. Платишь за тариф — часть идёт им.',
  TATN: 'Это Татнефть. Нефть и бензин. Смотрим на цену нефти и график.',
  MOEX: 'Это Московская биржа. Площадка, где торгуют акциями. Смотрит на объёмы торгов.',
  VTBR: 'Это ВТБ. Ещё один крупный банк. Часто дешёвый по цене за акцию.',
  AFLT: 'Это Аэрофлот. Самолёты и билеты. Сильно зависит от сезона и топлива.',
};

export const hintFor = (ticker) => CUBE_HINTS[ticker] || null;
