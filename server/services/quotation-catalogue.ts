export function catalogueError(lines: Array<{itemNumber:number,material?:{floorPrice?:number|null}|null,sellingPricePerUnitExVat:number}>) {
  for(const line of lines) {
    if (!line.material) return {code:'INVALID_MATERIAL',error:'Quotation line '+line.itemNumber+': select a catalogue product or service before conversion.'};
    if (line.sellingPricePerUnitExVat < (line.material.floorPrice ?? 0)) return {code:'BELOW_FLOOR_PRICE',error:'Quotation line '+line.itemNumber+' is below the catalogue floor price.'};
  }
}
