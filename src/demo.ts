import type { Kind, Locale, Row } from './contracts'

export function demoRows(locale:Locale):Row[] {
  const fee = {'en-CA':'Atlas · Bank fee','es-MX':'Atlas · Comisión','fr-CA':'Atlas · Frais'}[locale]
  // Fictitious transactions. Brand names stay the same across languages.
  const examples:[string,string,number,Kind?][]=[
    ['09-02','Spotify',1299],['09-06','Mercado Iris',8530],['09-19','Café Flora',475],
    ['09-21','Uber Eats',3810],['09-26','Alto Studio',17450],['09-27','Alto Studio',1400,'refund'],
    ['10-02','Spotify',1299],['10-08','Bistro Soleil',6470],['10-14','Café Luna',620],
    ['10-16','Netflix',1899],['10-19','Maison Balsa',12980],['10-24','DoorDash',3250],
    ['10-27','Atlas',50000,'transfer'],['11-02','Spotify',1299],['11-07','Boulangerie Mira',795],
    ['11-14','Mercado Azul',15240],['11-17','Crave',2199],['11-19','Uber Eats',2185],
    ['11-20','Metro Nord',375],['11-20','Metro Nord',375],['11-22',fee,1350],
    ['11-23','Café Flora',545],['11-24','Netflix',1899],['11-25','DoorDash',2840],
  ]
  return examples.map(([short,description,amount,kind],i)=>({
    id:'D'+(i+1),date:'2026-'+short,description,amount:BigInt(amount),currency:'CAD',kind:kind||'expense',
  }))
}
