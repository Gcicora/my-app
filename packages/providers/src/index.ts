export * from './types';
export * from './observability';
export * from './registry';

export {
  createBankOfCanadaProvider,
  type BankOfCanadaOptions,
} from './exchange-rate/bank-of-canada';
export {
  DEMO_USD_CAD_RATE,
  createManualExchangeRateProvider,
  createMockExchangeRateProvider,
  withExchangeRateCache,
} from './exchange-rate/manual-and-mock';

export {
  STATE_TAX_RULES,
  LOCAL_TAX_RULES,
  findLocalRule,
  hasNoSalesTax,
  type StateTaxRule,
  type LocalTaxRule,
} from './sales-tax/rate-tables';
export {
  chainSalesTaxProviders,
  createManualSalesTaxProvider,
  createMockSalesTaxProvider,
  createTableSalesTaxProvider,
  createTaxApiProvider,
  resolveTableSalesTax,
} from './sales-tax/providers';

export {
  chainBarcodeProviders,
  createCommercialBarcodeProvider,
  createDemoBarcodeProvider,
  createManualBarcodeProvider,
  createOpenFoodFactsProvider,
  withBarcodeCache,
} from './barcode/providers';

export {
  PRICE_SOURCES,
  createAmazonCaProvider,
  createWalmartCaProvider,
  createGoogleShoppingProvider,
  createOpenPricesProvider,
  createMultiSourceCanadaPriceProvider,
  type PriceSourceDescriptor,
  type PriceSourceId,
  type SourceOutcome,
  type MultiSourceResult,
} from './canada-price/sources';

export {
  chainCanadaPriceProviders,
  createManualCanadianPriceProvider,
  createMockCanadianPriceProvider,
  createShoppingApiProvider,
} from './canada-price/providers';

export {
  createDemoVisionProvider,
  createEdgeVisionProvider,
  createUnavailableVisionProvider,
} from './vision/providers';

export {
  ALL_DEMO_OFFERS,
  DEMO_PRODUCTS,
  findDemoProduct,
  type DemoProduct,
} from './demo/catalogue';
export {
  DEMO_SCENARIOS,
  findScenario,
  type DemoScenario,
  type DemoScenarioItem,
} from './demo/scenarios';
