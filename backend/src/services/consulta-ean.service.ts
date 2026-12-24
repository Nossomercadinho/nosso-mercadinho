// Consulta somente o código público de barras; preço, estoque e identidade ficam no sistema.
export async function consultarNomeProdutoExterno(ean: string, requisitar = fetch): Promise<string | null> {
  if (!/^(?:\d{8}|\d{12,14})$/.test(ean)) return null;
  try {
    const url = new URL('https://world.openfoodfacts.org/api/v2/product/' + ean + '.json');
    url.searchParams.set('fields', 'product_name_pt,product_name,generic_name_pt,generic_name');
    url.searchParams.set('product_type', 'all');
    const resposta = await requisitar(url, {
      headers: { 'User-Agent': 'NossoMercadinho/1.0 (https://nosso-mercadinho-33tb.vercel.app)', Accept: 'application/json' },
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    });
    if (!resposta.ok) return null;
    const dados: any = await resposta.json();
    if (dados?.status !== 1 || !dados.product) return null;
    const nome = [dados.product.product_name_pt, dados.product.product_name, dados.product.generic_name_pt, dados.product.generic_name]
      .find(n => typeof n === 'string' && n.trim());
    return nome ? nome.trim().slice(0, 200) : null;
  } catch { return null; }
}
