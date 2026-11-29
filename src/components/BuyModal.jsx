import { useState } from 'react';

import { ChevronLeft, Plus, Minus, ArrowUpRight } from 'lucide-react';
import { fmtPrice, fmtChange } from '../utils/format';
import Mascot from './Mascot';

// --- ОБЩИЕ ЭЛЕМЕНТЫ ---

const Logo = () => (
  <div className="flex items-center gap-2">
    <span className="bg-yellow-400 text-black px-2 py-1 rounded-lg font-bold">T</span>
    <span className="text-xl font-bold text-gray-900 dark:text-white">T-Start</span>
  </div>
);

// Карточка акции (одинаковая для ПК и мобилки)
const StockCard = ({ stock }) => (
  <div className="flex items-center justify-between p-4 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 mb-6">
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center shrink-0">
        <span className="text-xl font-bold text-green-600 dark:text-green-400">S</span>
      </div>
      <div>
        <p className="font-bold text-gray-900 dark:text-white">{stock.name}</p>
        <p className="text-xs text-gray-500">{stock.ticker}</p>
      </div>
    </div>
    <div className="text-right">
      <p className="font-bold text-gray-900 dark:text-white">{fmtPrice(stock.price)}</p>
      <p className="text-xs font-medium text-green-500 flex items-center justify-end gap-0.5">
        <ArrowUpRight size={12} /> {fmtChange(stock.change)}
      </p>
    </div>
  </div>
);

// Селектор количества
const QuantitySelector = ({ quantity, setQuantity }) => {
  const handleMinus = () => setQuantity(Math.max(1, quantity - 1));
  const handlePlus = () => setQuantity(quantity + 1);

  return (
    <div className="mb-6">
      <p className="text-xs text-gray-500 mb-2">Количество</p>
      <div className="flex items-center justify-center gap-6 p-4 rounded-2xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800">
        <button onClick={handleMinus} className="w-10 h-10 rounded-full border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Minus size={18} />
        </button>
        <div className="text-center">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{quantity}</p>
          <p className="text-[10px] text-gray-500">штук</p>
        </div>
        <button onClick={handlePlus} className="w-10 h-10 rounded-full border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Plus size={18} />
        </button>
      </div>
    </div>
  );
};

// Блок с расчетами
const PriceDetails = ({ quantity, price }) => {
  const total = quantity * price;
  const commission = 0; // Комиссия 0 для демо
  const totalWithCommission = total + commission;

  return (
    <div className="mb-6 space-y-3">
      <div className="flex justify-between text-sm">
        <span className="text-gray-500">Цена за акцию</span>
        <span className="font-medium text-gray-900 dark:text-white">{fmtPrice(price)}</span>
      </div>
      <div className="flex justify-between text-sm">
        <span className="text-gray-500">К оплате</span>
        <span className="font-medium text-gray-900 dark:text-white">{fmtPrice(total)}</span>
      </div>
      <div className="flex justify-between text-sm">
        <span className="text-gray-500">На счёте</span>
        <span className="font-medium text-gray-900 dark:text-white">1 000 ₽</span>
      </div>
      <div className="flex justify-between text-sm pt-3 border-t border-gray-100 dark:border-gray-800">
        <span className="text-gray-500">Останется</span>
        <span className="font-bold text-gray-900 dark:text-white">{fmtPrice(1000 - totalWithCommission)}</span>
      </div>
    </div>
  );
};

// Подсказка с маскотом
const MascotTip = ({ text, activeOutfit }) => (
  <div className="p-4 rounded-2xl bg-[#fdf8eb] dark:bg-[#2a2416] border border-yellow-100 dark:border-yellow-900/30 flex items-center gap-3 mb-6">
    <Mascot outfitId={activeOutfit} size={48} />
    <p className="text-xs text-gray-700 dark:text-gray-300 leading-tight">
      {text}
    </p>
  </div>
);

// --- ГЛАВНЫЙ КОМПОНЕНТ ---

export default function BuyModal({ stock, activeOutfit, onBack, onBuy, mode = 'buy' }) {
  const [quantity, setQuantity] = useState(1);
  const isSell = mode === 'sell';
  const title = isSell ? 'Продажа' : 'Покупка';
  const actionLabel = isSell ? 'Продать на' : 'Купить на';
  const tipText = isSell
    ? 'Это учебный счёт. Сделка пройдёт мгновенно — зачисление будет учебным.'
    : 'Это учебный счёт. Покупка пройдёт мгновенно — списание будет учебным.';

  const handleBuy = () => {
    if (onBuy) onBuy(stock, quantity);
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a]">
      {/* --- DESKTOP ВЕРСИЯ --- */}
      <div className="hidden md:block w-full max-w-5xl mx-auto p-8">
        {/* Хедер */}
        <div className="flex items-center gap-4 mb-8">
          <Logo />
          <button onClick={onBack} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <ChevronLeft size={24} className="text-gray-900 dark:text-white" />
          </button>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-gray-900 dark:text-white">{stock.name}</span>
            <span className="text-sm text-gray-500">{stock.ticker}</span>
          </div>
        </div>

        {/* Заголовок */}
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">{title}</h1>
          <p className="text-sm text-gray-500">Песочница</p>
        </div>

        {/* Сетка: слева - форма, справа - подсказка и кнопка */}
        <div className="grid grid-cols-2 gap-8">
          {/* Левая колонка */}
          <div>
            <StockCard stock={stock} />
            <QuantitySelector quantity={quantity} setQuantity={setQuantity} />
            <PriceDetails quantity={quantity} price={stock.price} />
          </div>

          {/* Правая колонка */}
          <div className="flex flex-col justify-between">
            <div>
              <MascotTip 
                text={tipText} 
                activeOutfit={activeOutfit} 
              />
              <button onClick={handleBuy} className="w-full bg-yellow-400 text-black font-bold py-4 rounded-2xl hover:bg-yellow-500 transition-colors shadow-lg">
                {actionLabel} {fmtPrice(quantity * stock.price)}
              </button>
            </div>
            <p className="text-[10px] text-gray-400 mt-4">
              Демо-данные, не актуальные котировки.
            </p>
          </div>
        </div>
      </div>

      {/* --- MOBILE ВЕРСИЯ --- */}
      <div className="md:hidden w-full max-w-md mx-auto p-4">
        {/* Хедер */}
        <div className="flex items-center gap-3 mb-6">
          <button onClick={onBack} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors">
            <ChevronLeft size={24} className="text-gray-900 dark:text-white" />
          </button>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center">
              <span className="text-sm font-bold text-green-600">S</span>
            </div>
            <div>
              <p className="font-bold text-gray-900 dark:text-white text-sm">{stock.name}</p>
              <p className="text-[10px] text-gray-500">{stock.ticker}</p>
            </div>
          </div>
        </div>

        {/* Заголовок */}
        <div className="mb-4">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{title}</h1>
          <p className="text-xs text-gray-500">Песочница</p>
        </div>

        <StockCard stock={stock} />
        <QuantitySelector quantity={quantity} setQuantity={setQuantity} />
        <PriceDetails quantity={quantity} price={stock.price} />
        
        <MascotTip 
          text={tipText} 
          activeOutfit={activeOutfit} 
        />

        <button onClick={handleBuy} className="w-full bg-yellow-400 text-black font-bold py-4 rounded-2xl hover:bg-yellow-500 transition-colors shadow-lg">
          {actionLabel} {fmtPrice(quantity * stock.price)}
        </button>
        
        <p className="text-[10px] text-gray-400 text-center mt-4">
          Демо-данные, не актуальные котировки.
        </p>
      </div>
    </div>
  );
}