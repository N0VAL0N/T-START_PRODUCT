import { useUserStore } from '../store/userStore';
import SandboxTournament from './SandboxTournament';
import RealTournament from './RealTournament';

// Турнир — игровая механика песочницы. В реальном режиме показываем отдельный
// экран с доходностью реального портфеля и объяснением, почему рейтинг друзей
// остаётся в виртуальном контуре.
export default function Tournament(props) {
  const isReal = useUserStore((s) => s.accountMode === 'real');
  return isReal ? <RealTournament /> : <SandboxTournament {...props} />;
}
