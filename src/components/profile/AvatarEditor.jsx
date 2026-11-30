import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut, RotateCcw, Check } from 'lucide-react';

const VIEW = 320;
const OUTPUT = 256;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

/**
 * Редактор аватара: квадратный кроп + зум + перетаскивание.
 * Сохраняет сжатый JPEG (data URL) — сервер принимает только jpeg/png/webp
 * и ограничивает размер, поэтому 256×256 при q=0.82 проходит с запасом.
 */
export default function AvatarEditor({ file, onCancel, onSave }) {
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const dragRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');

  const clampOffset = useCallback((next, currentZoom) => {
    const img = imgRef.current;
    if (!img) return { x: 0, y: 0 };
    const cover = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    const scale = cover * currentZoom;
    const maxX = Math.max(0, (img.naturalWidth * scale - VIEW) / 2);
    const maxY = Math.max(0, (img.naturalHeight * scale - VIEW) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  // Загрузка выбранного файла в память (object URL освобождаем при размонтировании).
  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setReady(true);
    };
    img.onerror = () => setError('Не удалось открыть изображение. Попробуй другой файл.');
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
      imgRef.current = null;
    };
  }, [file]);

  // Каждый кадр рисуем заново: так превью всегда совпадает с сохранённым кропом.
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !ready) return;
    const ctx = canvas.getContext('2d');
    const cover = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    const scale = cover * zoom;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.clearRect(0, 0, VIEW, VIEW);
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, VIEW, VIEW);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (VIEW - dw) / 2 + offset.x, (VIEW - dh) / 2 + offset.y, dw, dh);
  }, [ready, zoom, offset]);

  const changeZoom = (next) => {
    const value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(next) || 1));
    setZoom(value);
    setOffset((prev) => clampOffset(prev, value));
  };

  const onPointerDown = (e) => {
    if (!ready) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, origin: offset };
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    // Превью 320 px, но на экране может быть меньше — переводим CSS-пиксели в пиксели канваса.
    const rect = canvasRef.current?.getBoundingClientRect();
    const ratio = rect?.width ? VIEW / rect.width : 1;
    setOffset(clampOffset({
      x: drag.origin.x + (e.clientX - drag.x) * ratio,
      y: drag.origin.y + (e.clientY - drag.y) * ratio,
    }, zoom));
  };

  const onPointerUp = () => { dragRef.current = null; };

  const save = () => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    // Рисуем в отдельный канвас 256×256, чтобы не тащить 320-пиксельный кроп.
    const out = document.createElement('canvas');
    out.width = OUTPUT;
    out.height = OUTPUT;
    const ctx = out.getContext('2d');
    const factor = OUTPUT / VIEW;
    const cover = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
    const scale = cover * zoom;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, ((VIEW - dw) / 2 + offset.x) * factor, ((VIEW - dh) / 2 + offset.y) * factor, dw * factor, dh * factor);
    onSave(out.toDataURL('image/jpeg', 0.82));
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onCancel]);

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1e1e1e] border border-gray-100 dark:border-gray-800 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-extrabold text-gray-900 dark:text-white">Аватар</h2>
            <p className="text-xs text-gray-500 mt-0.5">Перетащи фото и подбери масштаб</p>
          </div>
          <button type="button" onClick={onCancel} className="p-2 -mr-1 rounded-xl text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Закрыть">
            <X size={20} />
          </button>
        </div>

        {error ? (
          <p className="text-sm text-red-500 py-8 text-center">{error}</p>
        ) : (
          <div className="relative rounded-2xl overflow-hidden bg-gray-900 touch-none select-none">
            <canvas
              ref={canvasRef}
              width={VIEW}
              height={VIEW}
              className="w-full h-auto block cursor-grab active:cursor-grabbing"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            {!ready && (
              <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm bg-gray-900">
                Загружаем фото…
              </div>
            )}
            {/* Маска-подсказка: круг в центре, чтобы видеть итоговый аватар. */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-3/4 h-3/4 rounded-full border-2 border-white/60 shadow-[0_0_0_9999px_rgba(0,0,0,0.18)]" />
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 mt-4">
          <button type="button" onClick={() => changeZoom(zoom - 0.1)} className="p-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300" aria-label="Уменьшить">
            <ZoomOut size={18} />
          </button>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step="0.01"
            value={zoom}
            onChange={(e) => changeZoom(e.target.value)}
            className="flex-1 accent-yellow-400"
            aria-label="Масштаб"
          />
          <button type="button" onClick={() => changeZoom(zoom + 0.1)} className="p-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300" aria-label="Увеличить">
            <ZoomIn size={18} />
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }}
            className="p-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"
            aria-label="Сбросить"
          >
            <RotateCcw size={18} />
          </button>
        </div>

        <div className="flex gap-2 mt-5">
          <button type="button" onClick={onCancel} className="flex-1 py-3 rounded-2xl bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 font-bold text-sm">
            Отмена
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!ready || !!error}
            className="flex-1 py-3 rounded-2xl bg-yellow-400 text-black font-bold text-sm hover:bg-yellow-300 disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <Check size={17} /> Сохранить
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
