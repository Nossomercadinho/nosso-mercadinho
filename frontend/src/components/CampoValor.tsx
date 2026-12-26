import { useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { InputHTMLAttributes, Ref } from 'react';
import { exibirValorMonetario, valorDigitado } from '../services/valorMonetarioPdv';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>,'type'|'value'|'onChange'|'step'|'min'|'max'|'inputMode'> & {
  value: string;
  onChange: (valor: string)=>void;
  min?: number;
  max?: number;
  ref?: Ref<HTMLInputElement>;
};
export default function CampoValor({value,onChange,min=0,max=999999999.99,ref,placeholder='0,00',...props}: Props) {
  const input=useRef<HTMLInputElement>(null);
  useImperativeHandle(ref,()=>input.current!,[]);
  useLayoutEffect(()=>{
    const n=Number(value.replace(',','.'));
    input.current?.setCustomValidity(value && (!Number.isFinite(n)||n<min||n>max) ? 'Informe um valor entre '+exibirValorMonetario(String(min))+' e '+exibirValorMonetario(String(max))+'.' : '');
  },[value,min,max]);
  return <input {...props} ref={input} type="text" inputMode="numeric" data-valor-monetario="true" autoComplete="off" placeholder={placeholder} value={exibirValorMonetario(value)} onChange={e=>{
    const proximo=valorDigitado(e.target.value);
    if (proximo===null || (proximo && Number(proximo)>max)) return;
    onChange(proximo);
  }}/>;
}
