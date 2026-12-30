import { useEffect, useState } from 'react';
import { formatarRelogioPdv } from '../services/relogioPdv';

export default function RelogioPdv() {
  // Estado isolado: a atualização não interfere no carrinho nem no foco do leitor.
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const atualizar = () => setAgora(new Date());
    const intervalo = window.setInterval(atualizar, 1000);
    document.addEventListener('visibilitychange', atualizar);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', atualizar);
    };
  }, []);
  const { data, horario } = formatarRelogioPdv(agora);
  return (
    <time className="pos-clock" dateTime={agora.toISOString()} title="Data e horário de Brasília">
      <span className="pos-clock-date">{data}</span>
      <strong className="pos-clock-time">{horario}</strong>
    </time>
  );
}
