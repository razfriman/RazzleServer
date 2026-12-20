// Read v55's Cash Shop catalogue from Etc/Commodity.img (every product: its
// item, how many, price in NX, days it lasts, gender and sort order) and the
// shop's tabs from Etc/Category.img. A product's serial number (SN) says where
// it is shown: SN / 10,000,000 is the category and the next two digits the tab.
import { isProps, type Props, type Value, type WzSource } from './archive.ts';

export interface Product {
  /** The product's serial number, which buying asks for. */
  sn: number;
  item: number;
  count: number;
  /** In NX. */
  price: number;
  /** Days until it expires; 0 lasts for ever. */
  days: number;
  /** 0 men, 1 women, 2 both. */
  gender: number;
  /** Higher shows first. */
  priority: number;
}
export interface ShopCategory {
  category: number;
  tab: number;
  name: string;
}
export interface Catalogue {
  products: Product[];
  categories: ShopCategory[];
}

const props = (v: Value | undefined): Props | undefined => (isProps(v) ? v : undefined);
function num(p: Props | undefined, key: string) {
  const v = p?.get(key);
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}

/** The tab a product is shown on, from its SN. */
export const productTab = (sn: number) => ({
  category: Math.floor(sn / 10000000),
  tab: Math.floor(sn / 100000) % 100,
});

/** The products on sale, and the shop's tabs; empty for a client without them. */
export function readCatalogue(a: WzSource): Catalogue {
  const products: Product[] = [];
  for (const [, v] of props(a.find('Etc/Commodity.img')?.value) ?? []) {
    const p = props(v);
    const sn = num(p, 'SN'),
      item = num(p, 'ItemId');
    if (sn === undefined || item === undefined || num(p, 'OnSale') !== 1) continue;
    // The 80000000s are the client's own one-NX quest tokens, not products.
    if (sn >= 80000000) continue;
    const gender = num(p, 'Gender') ?? 2;
    products.push({
      sn,
      item,
      count: Math.max(1, num(p, 'Count') ?? 1),
      price: num(p, 'Price') ?? 0,
      days: num(p, 'Period') ?? 0,
      gender: gender === 0 || gender === 1 ? gender : 2,
      priority: num(p, 'Priority') ?? 0,
    });
  }
  products.sort((x, y) => x.sn - y.sn);
  const categories: ShopCategory[] = [];
  for (const [, v] of props(a.find('Etc/Category.img')?.value) ?? []) {
    const p = props(v);
    const category = num(p, 'Category'),
      tab = num(p, 'CategorySub'),
      name = p?.get('Name');
    // Category 8 is the client's help pages, not products.
    if (category === undefined || tab === undefined || typeof name !== 'string' || category === 8)
      continue;
    categories.push({ category, tab, name });
  }
  return { products, categories };
}
