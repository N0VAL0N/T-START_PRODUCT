import { Loader2 } from 'lucide-react';
import RealAccountNotice from './RealAccountNotice';

/**
 * Единые состояния реального контура: загрузка, не настроено, нет доступа,
 * ошибка, нет счетов. Страницы передают сюда результат useRealAccount.
 */
export default function RealAccountGate({ state, children }) {
  const { status, accounts = [], loading, error, accessError } = state || {};

  if (loading && !status) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 size={34} className="animate-spin text-yellow-500" />
      </div>
    );
  }
  if (!status && error) {
    return (
      <RealAccountNotice
        variant="error"
        title="Не удалось проверить реальный счёт"
        description={error}
      />
    );
  }
  if (!status?.enabled) {
    return (
      <RealAccountNotice
        variant="setup"
        title="Реальный счёт не подключён на сервере"
        description="В Vercel должны быть заданы MCP_URL, MCP_TOKEN и MCP_READ_ONLY=1. После добавления переменных перезапустите deployment."
      />
    );
  }
  if (status?.accountsEnabled === false) {
    return (
      <RealAccountNotice
        variant="setup"
        title="Аккаунты на сервере выключены"
        description="Реальный счёт требует входа в профиль: задайте DATABASE_URL и JWT_SECRET. Без них контур закрыт fail-closed."
      />
    );
  }
  if (status?.accessEnabled === false) {
    return (
      <RealAccountNotice
        variant="setup"
        title="На сервере не настроен код доступа"
        description="Для реального счёта нужны MCP_ACCESS_CODE и JWT_SECRET — тот же код, что и в настройках MCP. Транспорт готов, но контур закрыт fail-closed."
      />
    );
  }
  if (accessError) {
    return (
      <RealAccountNotice
        variant="access"
        title="Нужен доступ к реальному счёту"
        description="Сначала подтвердите код доступа в настройках. Это отдельный контур: он не влияет на игровой портфель и песочницу."
      />
    );
  }
  if (error && accounts.length === 0) {
    return (
      <RealAccountNotice
        variant="error"
        title="Не удалось загрузить реальный счёт"
        description={error}
      />
    );
  }
  if (accounts.length === 0) {
    return (
      <RealAccountNotice
        variant="empty"
        title="Нет доступных реальных счетов"
        description="Токен действителен, но брокер не вернул ни одного счёта. Проверьте MCP_ACCOUNT_ID: если он задан, доступен только этот счёт."
      />
    );
  }
  return children;
}
