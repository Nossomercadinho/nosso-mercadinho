// Envia apenas o código público de barras. Nenhum dado de cliente, preço ou venda.
type Sugestao = {nome:string;origem:string};
const fatos:Record<string,string>={'world.openfoodfacts.org':'Open Food Facts','world.openbeautyfacts.org':'Open Beauty Facts','world.openproductsfacts.org':'Open Products Facts','world.openpetfoodfacts.org':'Open Pet Food Facts'};
const headers={'User-Agent':'NossoMercadinho/1.1 (https://nosso-mercadinho-33tb.vercel.app)',Accept:'application/json'};
// Referências individuais confirmadas no catálogo oficial do fabricante.
// São sugestões de nomenclatura, nunca cadastros automáticos ou preços.
const referenciasVerificadas:Record<string,Sugestao>={
  '7897200607695':{nome:'Batata Palito Canção Tradicional 400 g',origem:'Catálogo oficial Canção Alimentos'},
};
// Fonte: https://cancaoalimentos.com.br/produto/23/batatas-palito-cancao-tradicional
const cache=new Map<string,{valor:Sugestao;expira:number}>();
let proximaUpc=0, chamadasUpc=0, diaUpc='';
let proximaCosmos=0;
const normalizar=(v:unknown)=>String(v??'').replace(/^0+/,'');
const texto=(v:unknown)=>typeof v==='string' ? v.trim().replace(/\s+/g,' ').slice(0,200) : '';
const comparavel=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
function nomeFatos(p:any):string {
  const nome=[p.product_name_pt,p.product_name,p.generic_name_pt,p.generic_name].map(texto).find(Boolean);
  if(!nome)return '';
  const marca=texto(p.brands).split(',')[0].trim();
  const quantidade=texto(p.quantity);
  const complementos=[marca,quantidade].filter(v=>comparavel(v) && !comparavel(nome).includes(comparavel(v)));
  return texto([nome,...complementos].join(' '));
}
async function consultarFatos(ean:string,requisitar:typeof fetch,host='world.openfoodfacts.org'):Promise<Sugestao|null> {
  try {
    let url=new URL('https://'+host+'/api/v2/product/'+ean+'.json');
    const signal=AbortSignal.timeout(3500);
    for(let n=0;n<3;n++) {
      url.searchParams.set('fields','code,product_name_pt,product_name,generic_name_pt,generic_name,brands,quantity');
      url.searchParams.set('product_type','all');url.searchParams.set('lc','pt');url.searchParams.set('cc','br');
      const r=await requisitar(url,{headers,signal,redirect:'manual'});
      if (r.status>=300 && r.status<400) {
        const destino=r.headers.get('location');
        if (!destino) return null;
        const next=new URL(destino,url);
        // Redirecionamentos só para os domínios oficiais e o mesmo código.
        if(next.protocol!=='https:' || !Object.hasOwn(fatos,next.hostname) || next.username || next.password || next.port || !/^\/api\/v2\/product\/\d+(?:\.json)?$/.test(next.pathname) || normalizar(next.pathname.match(/product\/(\d+)/)?.[1])!==normalizar(ean)) return null;
        url=next;continue;
      }
      if (!r.ok) return null;
      const d:any=await r.json(),p=d?.product;
      if(d.status!==1 || !p || ((d.code||p.code) && normalizar(d.code||p.code)!==normalizar(ean))) return null;
      const nome=nomeFatos(p);
      return nome?{nome,origem:fatos[url.hostname]}:null;
    }
  } catch {}
  return null;
}
async function consultarUpc(ean:string,requisitar:typeof fetch):Promise<Sugestao|null> {
  const agora=Date.now(),dia=new Date(agora).toISOString().slice(0,10);
  if(dia!==diaUpc){diaUpc=dia;chamadasUpc=0;}
  // A API gratuita limita a frequência e 100 consultas/dia por IP.
  if(requisitar===fetch && (agora<proximaUpc || chamadasUpc>=100)) return null;
  if(requisitar===fetch){proximaUpc=agora+10000;chamadasUpc++;}
  try {
    const url=new URL('https://api.upcitemdb.com/prod/trial/lookup');url.searchParams.set('upc',ean);
    const r=await requisitar(url,{headers,signal:AbortSignal.timeout(3000),redirect:'error'});
    if(r.status===429 && requisitar===fetch){
      const reset=Number(r.headers.get('x-ratelimit-reset'))*1000;
      proximaUpc=Math.max(proximaUpc,Number.isFinite(reset)?reset:0,agora+60000);
    }
    if(!r.ok)return null;
    const d:any=await r.json();
    const item=Array.isArray(d.items)?d.items.find((i:any)=>[i.ean,i.upc,i.gtin].some(c=>c && normalizar(c)===normalizar(ean))):null;
    const nome=texto(item?.title);
    return nome?{nome,origem:'UPCitemdb'}:null;
  }catch{return null;}
}
// Integração opcional: configure ambas as credenciais no ambiente do servidor.
async function consultarCosmos(ean:string,requisitar:typeof fetch):Promise<Sugestao|null> {
  const token=process.env.COSMOS_API_TOKEN?.trim(), agente=process.env.COSMOS_API_USER_AGENT?.trim();
  if(!token || !agente || (requisitar===fetch && Date.now()<proximaCosmos))return null;
  try {
    const url=new URL('https://api.cosmos.bluesoft.com.br/gtins/'+ean+'.json');
    const r=await requisitar(url,{headers:{Accept:'application/json','User-Agent':agente,'X-Cosmos-Token':token},signal:AbortSignal.timeout(2800),redirect:'error'});
    if(!r.ok){
      if(requisitar===fetch && [401,403,429].includes(r.status))proximaCosmos=Date.now()+60*60*1000;
      return null;
    }
    const d:any=await r.json();
    const nome=texto(d?.description);
    return nome && d?.gtin && normalizar(d.gtin)===normalizar(ean)?{nome,origem:'Bluesoft Cosmos'}:null;
  }catch{return null;}
}
export async function consultarProdutoExterno(ean:string,requisitar=fetch):Promise<Sugestao|null> {
  if(!/^(?:\d{8}|\d{12,14})$/.test(ean))return null;
  const chave=normalizar(ean);
  const verificada=referenciasVerificadas[chave];
  if(verificada)return verificada;
  const anterior=cache.get(chave);
  if(requisitar===fetch && anterior && anterior.expira>Date.now())return anterior.valor;
  let valor=await consultarCosmos(ean,requisitar) || await consultarFatos(ean,requisitar);
  if(!valor){
    // Nem todo produto é alimento. Alguns registros não redirecionam corretamente.
    // Consultas em paralelo com prazo curto; priorizamos as bases especializadas.
    const alternativas=await Promise.all([
      consultarFatos(ean,requisitar,'world.openbeautyfacts.org'),
      consultarFatos(ean,requisitar,'world.openproductsfacts.org'),
      consultarFatos(ean,requisitar,'world.openpetfoodfacts.org'),
      consultarUpc(ean,requisitar),
    ]);
    valor=alternativas.find(v=>v!==null)??null;
  }
  if(valor && requisitar===fetch){
    if(cache.size>=500)cache.delete(cache.keys().next().value!);
    cache.set(chave,{valor,expira:Date.now()+24*60*60*1000});
  }
  return valor;
}
export async function consultarNomeProdutoExterno(ean:string,requisitar=fetch):Promise<string|null>{
  return (await consultarProdutoExterno(ean,requisitar))?.nome??null;
}
