export function operadorMarcosPdv(operador:unknown) {
  return String(operador||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/^\s*\d+\s*[-–.]\s*/,'').trim().toUpperCase()==='MARCOS';
}
export type ClienteLimitePdv = {creditoBloqueado?:number|null;limiteAposQuitacao?:number|null};
export function motivoLimiteIndisponivelPdv(autorizado:boolean,operador:unknown,cliente?:ClienteLimitePdv|null) {
  if(!autorizado) return 'Somente Marcos e Ana Flávia podem alterar limites.';
  if(Number(cliente?.creditoBloqueado||0)>0) return 'NÃO VENDER MAIS FIADO — bloqueio definitivo.';
  if(cliente?.limiteAposQuitacao!=null && !operadorMarcosPdv(operador)) return 'Bloqueado até quitar. Apenas Marcos pode liberar antecipadamente com senha.';
  return '';
}
