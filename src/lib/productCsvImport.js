export const PRODUCT_IMPORT_FIELD_OPTIONS = [
  { value: '', label: '— Ignore —' },
  { value: 'name', label: 'Product name' },
  { value: 'category', label: 'Category / leaf path' },
  { value: 'subcategory', label: 'Subcategory / leaf name' },
  { value: 'price', label: 'Selling price' },
  { value: 'minimum_sale_price', label: 'Minimum selling price' },
  { value: 'cost_price', label: 'Cost price' },
  { value: 'barcode', label: 'Barcode' },
  { value: 'color', label: 'Variant color' },
  { value: 'size', label: 'Variant size' },
  { value: 'stock_qty', label: 'Opening stock quantity' },
  { value: 'sku', label: 'Variant SKU' },
  { value: 'description', label: 'Description' },
]

function normalizeCategoryText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s*(?:›|\/|>)\s*/g, ' › ')
    .replace(/\s+/g, ' ')
}

export function parseProductCsv(text) {
  const input = String(text || '').replace(/^\uFEFF/, '')
  const records = []
  let record = []
  let field = ''
  let quoted = false

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]
    if (character === '"') {
      if (quoted && input[index + 1] === '"') {
        field += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (!quoted && character === ',') {
      record.push(field)
      field = ''
    } else if (!quoted && (character === '\n' || character === '\r')) {
      if (character === '\r' && input[index + 1] === '\n') index += 1
      record.push(field)
      field = ''
      if (record.some((cell) => cell.trim() !== '')) records.push(record)
      record = []
    } else {
      field += character
    }
  }

  if (quoted) throw new Error('CSV has an unclosed quoted field')
  if (field.length > 0 || record.length > 0) {
    record.push(field)
    if (record.some((cell) => cell.trim() !== '')) records.push(record)
  }
  if (records.length === 0) return { headers: [], rows: [] }

  const headers = records[0].map((header) => header.trim())
  if (headers.some((header) => !header)) throw new Error('CSV contains a blank column heading')
  const seenHeaders = new Set()
  for (const header of headers) {
    const key = header.toLowerCase()
    if (seenHeaders.has(key)) throw new Error(`CSV contains a duplicate column heading: "${header}"`)
    seenHeaders.add(key)
  }

  const rows = records.slice(1).map((cells, index) => {
    if (cells.length > headers.length && cells.slice(headers.length).some((cell) => cell.trim() !== '')) {
      throw new Error(`CSV row ${index + 2} has values beyond the last column heading`)
    }
    const row = {}
    headers.forEach((header, cellIndex) => {
      row[header] = cells[cellIndex] ?? ''
    })
    return { rowNumber: index + 2, values: row }
  })
  return { headers, rows }
}

export function guessProductCsvColumnMap(headers) {
  const mapping = {}
  const usedFields = new Set()

  for (const header of headers) {
    const normalized = header.toLowerCase().replace(/[_-]+/g, ' ')
    let field = ''
    if (normalized.includes('name') && !normalized.includes('category') && !normalized.includes('school')) {
      field = 'name'
    } else if (normalized.includes('minimum') && normalized.includes('price')) {
      field = 'minimum_sale_price'
    } else if (normalized.includes('sell') && normalized.includes('price')) {
      field = 'price'
    } else if (normalized.includes('cost') && normalized.includes('price')) {
      field = 'cost_price'
    } else if (normalized.includes('barcode') || normalized === 'upc' || normalized === 'ean') {
      field = 'barcode'
    } else if (normalized.includes('subcategory') || normalized.includes('sub category')) {
      field = 'subcategory'
    } else if (normalized.includes('category')) {
      field = 'category'
    } else if (normalized.includes('color')) {
      field = 'color'
    } else if (normalized.includes('size')) {
      field = 'size'
    } else if (normalized.includes('stock') || normalized === 'qty' || normalized.includes('quantity')) {
      field = 'stock_qty'
    } else if (normalized.includes('sku')) {
      field = 'sku'
    } else if (normalized.includes('description')) {
      field = 'description'
    } else if (normalized === 'price') {
      field = 'price'
    }

    if (field && !usedFields.has(field)) {
      mapping[header] = field
      usedFields.add(field)
    } else {
      mapping[header] = ''
    }
  }
  return mapping
}

function resolveLeafCategory(categoryValue, subcategoryValue, leafCategories) {
  const category = normalizeCategoryText(categoryValue)
  const subcategory = normalizeCategoryText(subcategoryValue)
  if (!category && !subcategory) return { error: 'A category or leaf subcategory is required' }

  const categoryParts = category ? category.split(' › ') : []
  const candidates = leafCategories.filter((leaf) => {
    const path = normalizeCategoryText(leaf.path_label || leaf.name)
    const name = normalizeCategoryText(leaf.name)
    if (category && subcategory) {
      if (path === normalizeCategoryText(`${category} › ${subcategory}`)) return true
      const pathParts = path.split(' › ')
      const categoryPathMatches = pathParts.some((_, start) =>
        pathParts.slice(start, start + categoryParts.length).every((part, index) => part === categoryParts[index])
      )
      return (
        pathParts[pathParts.length - 1] === subcategory &&
        categoryPathMatches
      )
    }
    const value = category || subcategory
    return path === value || name === value
  })

  if (candidates.length === 1) return { category: candidates[0] }
  if (candidates.length > 1) return { error: 'Category is ambiguous; use its full leaf path' }
  return { error: 'Category does not match an available leaf category' }
}

export function buildProductCsvPreview(rows, headers, columnMap, leafCategories) {
  const mappingErrors = []
  const mappedFields = Object.values(columnMap).filter(Boolean)
  const duplicateFields = mappedFields.filter((field, index) => mappedFields.indexOf(field) !== index)
  if (duplicateFields.length) mappingErrors.push('Each CSV column can map to only one product field')
  if (!mappedFields.includes('name')) mappingErrors.push('Map a column to Product name')
  if (!mappedFields.includes('price')) mappingErrors.push('Map a column to Selling price')
  if (!mappedFields.includes('category') && !mappedFields.includes('subcategory')) {
    mappingErrors.push('Map a column to Category or Subcategory')
  }
  if (leafCategories.length === 0) mappingErrors.push('No product leaf categories are available')

  const previewRows = rows.map(({ rowNumber, values }) => {
    const raw = {}
    headers.forEach((header) => {
      const field = columnMap[header]
      if (field) raw[field] = values[header] ?? ''
    })

    const errors = []
    const name = String(raw.name || '').trim()
    if (!name) errors.push('Product name is required')

    const priceText = String(raw.price ?? '').trim()
    const price = priceText ? Number(priceText) : NaN
    if (!priceText || !Number.isFinite(price) || price <= 0) {
      errors.push('Selling price must be greater than zero')
    }

    const costText = String(raw.cost_price ?? '').trim()
    const costPrice = costText ? Number(costText) : 0
    if (!Number.isFinite(costPrice) || costPrice < 0) errors.push('Cost price must be zero or greater')

    const minimumText = String(raw.minimum_sale_price ?? '').trim()
    const minimumSalePrice = minimumText ? Number(minimumText) : null
    if (minimumText && (!Number.isFinite(minimumSalePrice) || minimumSalePrice <= 0)) {
      errors.push('Minimum selling price must be greater than zero')
    } else if (minimumSalePrice != null && Number.isFinite(price) && minimumSalePrice > price) {
      errors.push('Minimum selling price cannot exceed selling price')
    }

    const stockText = String(raw.stock_qty ?? '').trim()
    const stockQty = stockText ? Number(stockText) : 0
    if (!Number.isSafeInteger(stockQty) || stockQty < 0) {
      errors.push('Opening stock must be a whole number of zero or more')
    }

    const categoryResult = resolveLeafCategory(raw.category, raw.subcategory, leafCategories)
    if (categoryResult.error) errors.push(categoryResult.error)

    return {
      rowNumber,
      errors,
      data: {
        name,
        category_id: categoryResult.category?.id || null,
        category_label: categoryResult.category?.path_label || categoryResult.category?.name || '',
        price: Number.isFinite(price) ? price : null,
        cost_price: Number.isFinite(costPrice) ? costPrice : null,
        minimum_sale_price: Number.isFinite(minimumSalePrice) ? minimumSalePrice : null,
        barcode: String(raw.barcode || '').trim() || null,
        color: String(raw.color || '').trim() || '—',
        size: String(raw.size || '').trim() || '—',
        stock_qty: Number.isSafeInteger(stockQty) && stockQty >= 0 ? stockQty : null,
        sku: String(raw.sku || '').trim() || null,
        description: String(raw.description || '').trim() || null,
      },
    }
  })

  for (const [field, label] of [['barcode', 'Barcode'], ['sku', 'SKU']]) {
    const seen = new Map()
    for (const row of previewRows) {
      const value = row.data[field]
      if (!value) continue
      if (seen.has(value)) {
        const first = seen.get(value)
        row.errors.push(`Duplicate ${label} also appears on row ${first.rowNumber}`)
        first.errors.push(`Duplicate ${label} also appears on row ${row.rowNumber}`)
      } else {
        seen.set(value, row)
      }
    }
  }

  return { mappingErrors, rows: previewRows }
}
