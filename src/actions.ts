import type { Finding, Locale } from './contracts'

const copy = {
  'en-CA': {
    action:'My action', week:'Week', chosen:'Selected cut', invalid:'Enter a positive amount up to the observed amount.',
    subscription:'Check which subscriptions I still use before they renew.',
    fee:'Review the fee on my statement and ask if it can be waived.',
    delivery:'Choose a delivery order I could pick up instead.',
    small:'Pick one frequent small purchase to skip next week.',
    duplicate:'Compare both charges with my receipts before disputing either one.',
    recurring:'Check the next billing date and decide whether to renew.',
    other:'Review these purchases and decide which ones I could skip.',
    matched:'Linked refunds', original:'Original charges', fx:'Conversions (rate, date, source)',
  },
  'es-MX': {
    action:'Mi acción',week:'Semana',chosen:'Recorte elegido',invalid:'Ingresa un importe positivo que no supere el monto observado.',
    subscription:'Revisar qué suscripciones sigo usando antes de que se renueven.',
    fee:'Verificar la comisión en mi estado de cuenta y preguntar cómo evitarla.',
    delivery:'Elegir un pedido que pueda recoger en persona.',
    small:'Elegir una compra pequeña que pueda omitir la próxima semana.',
    duplicate:'Comparar los cargos con mis recibos antes de hacer una aclaración.',
    recurring:'Verificar la próxima fecha de cobro y decidir si quiero renovar.',
    other:'Revisar estas compras y elegir cuáles podría evitar.',
    matched:'Devoluciones vinculadas',original:'Cargos originales',fx:'Conversiones (tipo, fecha, origen)',
  },
  'fr-CA': {
    action:'Mon action',week:'Semaine',chosen:'Réduction choisie',invalid:'Entrez un montant positif qui ne dépasse pas le montant observé.',
    subscription:'Vérifier quels abonnements me servent encore avant leur renouvellement.',
    fee:'Vérifier les frais sur mon relevé et demander comment les éviter.',
    delivery:'Choisir une commande que je pourrais aller chercher sur place.',
    small:'Choisir un petit achat dont je pourrais me passer la semaine prochaine.',
    duplicate:'Comparer les opérations à mes reçus avant de contester un débit.',
    recurring:'Vérifier la date du prochain prélèvement et décider si je renouvelle le service.',
    other:'Revoir ces achats et choisir ceux dont je pourrais me passer.',
    matched:'Remboursements associés',original:'Débits initiaux',fx:'Conversions (taux, date, source)',
  },
}
export const actionCopy = (locale:Locale)=>copy[locale]
export function actionLabel(locale:Locale, finding:Finding, custom?:string) {
  return custom?.trim() || copy[locale][finding.category]
}
