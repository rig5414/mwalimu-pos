/**
 * handlers.js — registers all IPC channels.
 * Each handler is the bridge between React (renderer) and SQLite (main).
 */

const crypto = require('crypto')
const { createMpesaGateway } = require('./mpesaGateway')
const { hashPin, isValidPin } = require('../auth/pin')
const { authenticateCredentials } = require('../auth/login')
const {
  getAdminSetupStatus,
  recoverAdmin,
  registerFirstAdmin,
  rotateRecoveryCode,
} = require('../auth/adminSetup')
const { getRequiredRole } = require('../auth/ipcPolicy')
const { createSessionManager } = require('../auth/session')
const uuidv4 = () => crypto.randomUUID()
const {
  inferCategoryType,
  serializeVariantAttributes,
  parseVariantAttributes,
  getCategoryPathNames,
  buildCategoryTreeRows,
  flattenCategoryTree,
  resolveProductCategoryId,
  isInnerwearAlias,
  validateCategoryParent,
  validateUniqueNameUnderParent,
  getDescendantIds,
  getNextSortOrder,
  getProductAssignableLeaves,
  assertProductCategoryLeaf,
} = require('../db/categoryHelpers')

function toNodeBuffer(data) {
  if (data == null) return null
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (data?.type === 'Buffer' && Array.isArray(data.data)) return Buffer.from(data.data)
  if (Array.isArray(data)) return Buffer.from(data)
  if (typeof data === 'object') {
    const values = Object.values(data)
    if (values.length > 0 && typeof values[0] === 'number') return Buffer.from(values)
  }
  return Buffer.from(data)
}

function bufferToIconDataUrl(buffer) {
  const buf = toNodeBuffer(buffer)
  if (!buf?.length) return null
  let mime = 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8) mime = 'image/jpeg'
  else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) mime = 'image/png'
  return `data:${mime};base64,${buf.toString('base64')}`
}

module.exports.register = function (ipcMain, db, logger = console, mainWindow) {
  const sessions = createSessionManager(mainWindow)
  const authorize = (event, role) => {
    const user = sessions.get(event, role)
    const currentUser = db.prepare('SELECT role, is_active FROM users WHERE id = ?').get(user.id)
    if (!currentUser || !currentUser.is_active || currentUser.role !== user.role) {
      sessions.clear(event)
      throw new Error('Your account is no longer active. Please sign in again.')
    }
    return user
  }
  const loginAttempts = new Map()
  const buildAdminUser = ({ name, username, pin } = {}) => {
    const cleanName = String(name || '').trim()
    const cleanUsername = String(username || '').trim().toLowerCase()
    if (!cleanName || cleanName.length > 100) throw new Error('Enter a valid administrator name')
    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      throw new Error('Username must be 3 to 32 characters using letters, numbers, dots, underscores, or hyphens')
    }
    if (!isValidPin(pin)) throw new Error('PIN must contain 6 to 12 digits')
    return {
      id: uuidv4(),
      name: cleanName,
      username: cleanUsername,
      pin_hash: hashPin(pin),
    }
  }
  const mpesaGateway = createMpesaGateway({
    db,
    ipcMain,
    logger,
    authorize,
  })

  const enrichStockRow = (row) => {
    const category_path = getCategoryPathNames(db, row.category_id)
    const root_category = category_path[0] || row.category_name
    let attributes = parseVariantAttributes(row.attributes)
    if (!attributes && row.school_id) attributes = { badge: 'badged' }
    if (!attributes) attributes = { badge: 'plain' }
    return {
      ...row,
      category_path,
      root_category,
      attributes,
      subcategory: row.subcategory || category_path[category_path.length - 1] || null,
    }
  }

  const syncProductSubcategory = (categoryId) => {
    const path = getCategoryPathNames(db, categoryId)
    return path.length > 1 ? path[path.length - 1] : path[0] || null
  }

  const normalizeProductCategory = (category_id, subcategory) => {
    const resolvedId = resolveProductCategoryId(db, category_id, subcategory)
    const sub = subcategory?.trim() || syncProductSubcategory(resolvedId)
    return { category_id: resolvedId, subcategory: sub }
  }

  const insertVariants = (productId, variants, { school_id } = {}) => {
    const insertVariant = db.prepare(`
      INSERT INTO product_variants (id, product_id, color, color_hex, size, sku, stock_qty, attributes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const v of variants || []) {
      const badge = v.attributes?.badge || (school_id ? 'badged' : 'plain')
      const attrs = serializeVariantAttributes(v.attributes || { badge })
      insertVariant.run(
        uuidv4(),
        productId,
        v.color || null,
        v.color_hex || null,
        v.size || null,
        v.sku || null,
        Number(v.stock_qty) || 0,
        attrs
      )
    }
  }

  // ── Helper ─────────────────────────────────────────────────────────────────
  const handle = (channel, fn, { public: isPublic = false, role = getRequiredRole(channel) } = {}) => {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        sessions.assertTrustedSender(event)
        const user = isPublic ? null : authorize(event, role || undefined)
        const data = await Promise.resolve(fn(payload, user, event))
        return { ok: true, data }
      } catch (err) {
        console.error(`IPC error [${channel}]:`, err.message)
        return { ok: false, error: err.message }
      }
    })
  }

  // ── Browse tree (category-driven, shows empty folders) ────────────────────
  handle('categories:getBrowseTree', ({ include_inactive = false } = {}) => {
    const allCategories = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all()

    const productCounts = new Map()
    const stockTotals = new Map()
    const products = db.prepare(`
      SELECT p.category_id, COUNT(DISTINCT p.id) as p_cnt, COALESCE(SUM(pv.stock_qty), 0) as qty
      FROM products p
      LEFT JOIN product_variants pv ON pv.product_id = p.id
      WHERE (? = 1 OR p.is_active = 1)
      GROUP BY p.category_id
    `).all(include_inactive ? 1 : 0)
    for (const p of products) {
      productCounts.set(p.category_id, Number(p.p_cnt))
      stockTotals.set(p.category_id, Number(p.qty))
    }

    const catMap = new Map()
    for (const c of allCategories) {
      catMap.set(c.id, { ...c, pCount: productCounts.get(c.id) || 0, qty: stockTotals.get(c.id) || 0 })
    }

    // Accumulate leaf counts upward to parents
    for (const cat of allCategories) {
      const pCount = productCounts.get(cat.id) || 0
      const qty = stockTotals.get(cat.id) || 0
      if (pCount === 0 && qty === 0) continue
      let current = cat.parent_id ? catMap.get(cat.parent_id) : null
      while (current) {
        current.pCount += pCount
        current.qty += qty
        current = current.parent_id ? catMap.get(current.parent_id) : null
      }
    }

    const byParent = new Map()
    for (const c of allCategories) {
      const key = c.parent_id || '__root__'
      if (!byParent.has(key)) byParent.set(key, [])
      byParent.get(key).push(c)
    }
    for (const list of byParent.values()) {
      list.sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name))
    }

    function walk(parentKey, depth, pathNames, parentRow = null) {
      let nodes = byParent.get(parentKey) || []
      let sawInnerwearRoot = false
      nodes = nodes.filter((c) => {
        if (parentKey === '__root__' && isInnerwearAlias(c.name)) {
          if (sawInnerwearRoot) return false
          sawInnerwearRoot = true
        }
        if (parentRow && isInnerwearAlias(parentRow.name) && isInnerwearAlias(c.name)) return false
        return true
      })

      return nodes.map((c) => {
        const path = [...pathNames, c.name]
        const children = walk(c.id, depth + 1, path, c)
        const enriched = catMap.get(c.id) || c
        return {
          ...c,
          depth,
          path,
          path_label: path.join(' › '),
          is_leaf: children.length === 0,
          product_count: enriched.pCount || 0,
          total_qty: enriched.qty || 0,
          children,
        }
      })
    }
    return walk('__root__', 0, [])
  })

  // ── Auth ───────────────────────────────────────────────────────────────────
  handle('auth:getSetupStatus', () => getAdminSetupStatus(db), { public: true })

  handle('auth:bootstrap', ({ name, username, pin } = {}, _user, event) => {
    const result = registerFirstAdmin(db, buildAdminUser({ name, username, pin }))
    sessions.establish(event, result.user)
    return result
  }, { public: true })

  handle('auth:recoverAdmin', ({ name, username, pin, recoveryCode } = {}, _user, event) => {
    const result = recoverAdmin(
      db,
      buildAdminUser({ name, username, pin }),
      String(recoveryCode || '')
    )
    sessions.establish(event, result.user)
    return result
  }, { public: true })

  handle('auth:rotateRecoveryCode', () => ({
    recoveryCode: rotateRecoveryCode(db),
  }), { role: 'admin' })

  handle('auth:login', ({ username, pin, role } = {}, _user, event) => {
    const attempts = loginAttempts.get(event.sender.id)
    if (attempts?.lockedUntil > Date.now()) {
      sessions.clear(event)
      throw new Error('Too many failed sign-in attempts. Please wait one minute and try again.')
    }
    let authenticated
    try {
      authenticated = authenticateCredentials(db, {
        username,
        pin: String(pin ?? ''),
        role,
      })
    } catch (err) {
      sessions.clear(event)
      const current = loginAttempts.get(event.sender.id)
      const failures = (current?.failures || 0) + 1
      loginAttempts.set(event.sender.id, {
        failures: failures >= 5 ? 0 : failures,
        lockedUntil: failures >= 5 ? Date.now() + 60_000 : 0,
      })
      throw err
    }
    loginAttempts.delete(event.sender.id)
    if (authenticated.needsUpgrade) {
      db.prepare("UPDATE users SET pin_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .run(hashPin(String(pin), { allowLegacyLength: true }), authenticated.user.id)
    }
    sessions.establish(event, authenticated.user)
    const { pin_hash, ...safeUser } = authenticated.user
    return safeUser
  }, { public: true })

  handle('auth:logout', (_payload, _user, event) => sessions.clear(event), { public: true })

  // ── Categories ─────────────────────────────────────────────────────────────
  handle('categories:getAll', () => {
    const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all()
    const prodCounts = db.prepare(`
      SELECT category_id, COUNT(*) as cnt FROM products WHERE is_active = 1 GROUP BY category_id
    `).all()
    const countMap = new Map(prodCounts.map(p => [p.category_id, p.cnt]))
    return rows.map((c) => ({
      ...c,
      path: getCategoryPathNames(db, c.id),
      path_label: getCategoryPathNames(db, c.id).join(' › '),
      product_count: countMap.get(c.id) || 0,
    }))
  })

  // Alias for AdminDevTools
  handle('categories:list', () => {
    const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all();
    return rows.map((c) => ({
      ...c,
      path: getCategoryPathNames(db, c.id),
      path_label: getCategoryPathNames(db, c.id).join(' › '),
    }));
  });

  handle('categories:getTree', () => {
    const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all()
    return buildCategoryTreeRows(rows)
  })

  handle('categories:getLeaves', () => {
    const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all()
    const tree = buildCategoryTreeRows(rows)
    return flattenCategoryTree(tree, { leavesOnly: true })
  })

  handle('categories:getProductLeaves', () => getProductAssignableLeaves(db))

  handle('categories:create', ({ name, parent_id, icon, sort_order, type }) => {
    const parentId = parent_id || null
    validateCategoryParent(db, null, parentId)
    const trimmedName = validateUniqueNameUnderParent(db, name, parentId)
    const parentRow = parentId
      ? db.prepare('SELECT * FROM categories WHERE id = ?').get(parentId)
      : null
    const id = uuidv4()
    const resolvedType = type || inferCategoryType(parentRow)
    const resolvedSort = sort_order ?? getNextSortOrder(db, parentId)
    db.prepare(
      'INSERT INTO categories (id, name, parent_id, icon, sort_order, type) VALUES (?,?,?,?,?,?)'
    ).run(id, trimmedName, parentId, icon || null, resolvedSort, resolvedType)
    return { id }
  })

  handle('categories:update', ({ id, name, parent_id, icon, sort_order, type }) => {
    const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id)
    if (!existing) throw new Error('Category not found')

    const parentId = parent_id || null
    validateCategoryParent(db, id, parentId)
    const trimmedName = validateUniqueNameUnderParent(db, name, parentId, id)

    const parentRow = parentId
      ? db.prepare('SELECT * FROM categories WHERE id = ?').get(parentId)
      : null
    const parentChanged = (parentId || null) !== (existing.parent_id || null)
    const resolvedType = type || (parentChanged ? inferCategoryType(parentRow) : (existing.type || inferCategoryType(parentRow)))
    db.prepare(`
      UPDATE categories
      SET name = ?, parent_id = ?, icon = ?, sort_order = ?, type = ?
      WHERE id = ?
    `).run(
      trimmedName,
      parentId,
      icon ?? existing.icon ?? null,
      sort_order ?? existing.sort_order ?? 0,
      resolvedType,
      id
    )
    return { ok: true }
  })

  handle('categories:delete', (id) => {
    const category = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(id)
    if (!category) throw new Error('Category not found')

    const childCount = db.prepare(
      'SELECT COUNT(*) as count FROM categories WHERE parent_id = ?'
    ).get(id)
    if (childCount.count > 0) {
      throw new Error('Delete or reassign subcategories first')
    }

    const productsInCategory = db.prepare(
      'SELECT COUNT(*) as count FROM products WHERE category_id = ?'
    ).get(id)

    let reassignedTo = null
    if (productsInCategory.count > 0) {
      const uncategorized = db.prepare(
        'SELECT id FROM categories WHERE name = ? LIMIT 1'
      ).get('Uncategorized')

      reassignedTo = uncategorized?.id || uuidv4()
      if (!uncategorized) {
        db.prepare(
          "INSERT INTO categories (id, name, icon, sort_order, type) VALUES (?, ?, ?, ?, 'root')"
        ).run(reassignedTo, 'Uncategorized', '📦', 9999)
      }

      db.prepare(
        'UPDATE products SET category_id = ?, updated_at = datetime(\'now\') WHERE category_id = ?'
      ).run(reassignedTo, id)
    }

    db.prepare('DELETE FROM categories WHERE id = ?').run(id)
    return { ok: true, reassigned_count: productsInCategory.count, reassigned_to: reassignedTo }
  })

  handle('categories:uploadIcon', ({ category_id, file }) => {
    if (!file || !file.data) {
      throw new Error('No file data provided')
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('Image file is too large (max 5MB)')
    }
    const allowedMimeTypes = ['image/jpeg', 'image/png']
    if (!allowedMimeTypes.includes(file.type)) {
      throw new Error('Invalid file format. Only JPEG and PNG are allowed.')
    }

    const buffer = toNodeBuffer(file.data)
    if (!buffer?.length) throw new Error('Invalid file data')

    const isJpeg = buffer[0] === 0xFF && buffer[1] === 0xD8
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47
    if (!isJpeg && !isPng) {
      throw new Error('Invalid image file. Only genuine JPEG and PNG files are accepted.')
    }

    db.prepare('UPDATE categories SET icon_data = ? WHERE id = ?').run(buffer, category_id)
    const dataUrl = bufferToIconDataUrl(buffer)
    return { size: file.size, mimeType: isJpeg ? 'image/jpeg' : 'image/png', dataUrl }
  })

  handle('categories:getIcon', ({ category_id }) => {
    const row = db.prepare('SELECT icon_data FROM categories WHERE id = ?').get(category_id)
    if (!row?.icon_data) return null
    return bufferToIconDataUrl(row.icon_data)
  })

  handle('categories:deleteIcon', ({ category_id }) => {
    db.prepare('UPDATE categories SET icon_data = NULL WHERE id = ?').run(category_id)
    return { ok: true }
  })

  // ── Products ───────────────────────────────────────────────────────────────
  handle('products:getAll', (filters = {}) => {
    let query = `
      SELECT p.*, c.name as category_name,
             GROUP_CONCAT(DISTINCT pv.color) as colors,
             SUM(pv.stock_qty) as total_stock
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN product_variants pv ON pv.product_id = p.id
      WHERE 1 = 1
    `
    const params = []
    if (!filters.include_inactive) query += ' AND p.is_active = 1'
    if (filters.category_id) { query += ' AND p.category_id = ?'; params.push(filters.category_id) }
    if (filters.search) { query += ' AND p.name LIKE ?'; params.push(`%${filters.search}%`) }
    query += ' GROUP BY p.id ORDER BY p.name'
    const rows = db.prepare(query).all(...params)
    return rows.map((p) => {
      const path = getCategoryPathNames(db, p.category_id)
      const school = p.school_id
        ? db.prepare('SELECT name FROM categories WHERE id = ?').get(p.school_id)
        : null
      return {
        ...p,
        category_path: path,
        path_label: path.length ? path.join(' › ') : p.category_name || 'Uncategorized',
        school_name: school?.name || null,
      }
    })
  })

  handle('products:getByBarcode', (barcode) => {
    const product = db.prepare(`
      SELECT p.*, c.name as category_name,
             SUM(pv.stock_qty) as total_stock
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN product_variants pv ON pv.product_id = p.id
      WHERE p.barcode = ? AND p.is_active = 1
      GROUP BY p.id
      LIMIT 1
    `).get(barcode)

    if (!product) throw new Error('Product not found')
    return product
  })

  handle('products:getById', (id) => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id)
    if (!product) throw new Error('Product not found')
    product.variants = db.prepare(
      'SELECT * FROM product_variants WHERE product_id = ? ORDER BY color, size'
    ).all(id)
    return product
  })

  const normalizeMinimumSalePrice = (value, listPrice) => {
    if (value === undefined || value === null || value === '') return null
    const minimumSalePrice = Number(value)
    if (!Number.isFinite(minimumSalePrice) || minimumSalePrice <= 0) {
      throw new Error('Minimum selling price must be greater than zero')
    }
    if (minimumSalePrice > Number(listPrice)) {
      throw new Error('Minimum selling price cannot exceed the listed selling price')
    }
    return minimumSalePrice
  }

  handle('products:create', ({ name, category_id, subcategory, school_id, icon, cost_price, price, minimum_sale_price, barcode, description, variants }) => {
    assertProductCategoryLeaf(db, category_id)
    const id = uuidv4()
    const { category_id: catId, subcategory: sub } = normalizeProductCategory(category_id, subcategory)
    const minimumSalePrice = normalizeMinimumSalePrice(minimum_sale_price, price)
    try {
      db.prepare(`
        INSERT INTO products (id, name, category_id, subcategory, school_id, icon, cost_price, price, minimum_sale_price, barcode, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, name, catId, sub || null, school_id || null, icon || null, cost_price || 0, price, minimumSalePrice, barcode || null, description || null)

      if (variants && variants.length > 0) {
        insertVariants(id, variants, { school_id })
      }
      return { id }
    } catch (err) {
      if (err.message.includes('UNIQUE constraint failed: products.barcode')) {
        throw new Error(`Barcode "${barcode}" is already assigned to another product.`)
      }
      throw err
    }
  })

  handle('products:update', ({ id, name, category_id, subcategory, school_id, icon, cost_price, price, minimum_sale_price, barcode, description, is_active, variants }) => {
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id)
    if (!existing) throw new Error('Product not found')

    const merged = {
      name: name ?? existing.name,
      category_id: category_id ?? existing.category_id,
      subcategory: subcategory !== undefined ? subcategory : existing.subcategory,
      school_id: school_id !== undefined ? school_id : existing.school_id,
      icon: icon !== undefined ? icon : existing.icon,
      cost_price: cost_price !== undefined ? cost_price : existing.cost_price,
      price: price !== undefined ? price : existing.price,
      minimum_sale_price: minimum_sale_price !== undefined ? minimum_sale_price : existing.minimum_sale_price,
      barcode: barcode !== undefined ? barcode : existing.barcode,
      description: description !== undefined ? description : existing.description,
      is_active: is_active !== undefined ? is_active : existing.is_active,
    }

    const categoryChanged = merged.category_id !== existing.category_id
    if (categoryChanged) assertProductCategoryLeaf(db, merged.category_id)
    merged.minimum_sale_price = normalizeMinimumSalePrice(merged.minimum_sale_price, merged.price)

    const { category_id: catId, subcategory: sub } = categoryChanged
      ? normalizeProductCategory(merged.category_id, merged.subcategory)
      : { category_id: existing.category_id, subcategory: existing.subcategory }

    try {
      db.transaction(() => {
        db.prepare(`
          UPDATE products
          SET name = ?, category_id = ?, subcategory = ?, school_id = ?, icon = ?, cost_price = ?, price = ?, minimum_sale_price = ?, barcode = ?, description = ?, is_active = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          merged.name,
          catId || null,
          sub || null,
          merged.school_id || null,
          merged.icon || null,
          merged.cost_price || 0,
          merged.price,
          merged.minimum_sale_price,
          merged.barcode || null,
          merged.description || null,
          merged.is_active ?? 1,
          id
        )

        if (Array.isArray(variants)) {
          const existingVariants = db.prepare(
            'SELECT id, color, size FROM product_variants WHERE product_id = ?'
          ).all(id)
          const existingById = new Map(existingVariants.map((variant) => [variant.id, variant]))
          const submittedIds = new Set()
          const newVariants = []

          for (const variant of variants) {
            if (!variant || typeof variant !== 'object') throw new Error('Product variant is invalid')
            const variantId = variant.id == null ? null : String(variant.id)
            if (variantId && submittedIds.has(variantId)) throw new Error('Product contains a duplicate variant')
            if (variantId) submittedIds.add(variantId)

            if (variantId && existingById.has(variantId)) continue
            if (variantId && db.prepare('SELECT product_id FROM product_variants WHERE id = ?').get(variantId)) {
              throw new Error('Variant does not belong to this product')
            }
            newVariants.push(variant)
          }

          for (const variant of existingVariants) {
            if (submittedIds.has(variant.id)) continue
            const history = db.prepare(`
              SELECT
                EXISTS(SELECT 1 FROM sale_items WHERE variant_id = ?) as has_sales,
                EXISTS(SELECT 1 FROM stock_movements WHERE variant_id = ?) as has_movements
            `).get(variant.id, variant.id)
            if (history.has_sales || history.has_movements) {
              throw new Error(`Cannot remove variant "${variant.color} / ${variant.size}" because it has sales or stock history`)
            }
            db.prepare('DELETE FROM product_variants WHERE id = ?').run(variant.id)
          }

          insertVariants(id, newVariants, { school_id: merged.school_id })
        }
      })()
      return { ok: true }
    } catch (err) {
      if (err.message.includes('UNIQUE constraint failed: products.barcode')) {
        throw new Error(`Barcode "${barcode}" is already assigned to another product.`)
      }
      throw err
    }
  })

  handle('products:delete', (id) => {
    const product = db.prepare('SELECT id, name FROM products WHERE id = ?').get(id)
    if (!product) throw new Error('Product not found')

    db.prepare('DELETE FROM product_variants WHERE product_id = ?').run(id)
    db.prepare('DELETE FROM products WHERE id = ?').run(id)
    return { ok: true }
  })

  // ── Variants (direct management) ───────────────────────────────────────────
  handle('variants:list', (productId) => {
    if (!productId) throw new Error('productId required');
    const rows = db.prepare(`
    SELECT pv.*, p.name as product_name
    FROM product_variants pv
    JOIN products p ON pv.product_id = p.id
    WHERE pv.product_id = ?
    ORDER BY pv.color, pv.size
  `).all(productId);
    return rows.map(v => ({
      ...v,
      attributes: parseVariantAttributes(v.attributes),
    }));
  });

  handle('variants:create', ({ product_id, color, color_hex, size, sku, stock_qty, attributes }) => {
    if (!product_id) throw new Error('product_id required');
    const product = db.prepare('SELECT id, school_id FROM products WHERE id = ?').get(product_id);
    if (!product) throw new Error('Product not found');

    const id = uuidv4();
    const finalSku = sku?.trim() || `${product_id.slice(0, 8)}-${color || ''}-${size || ''}`;
    const badge = attributes?.badge || (product.school_id ? 'badged' : 'plain');
    const attrs = serializeVariantAttributes(attributes || { badge });

    try {
      db.prepare(`
      INSERT INTO product_variants (id, product_id, color, color_hex, size, sku, stock_qty, attributes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, product_id, color || null, color_hex || null, size || null, finalSku, stock_qty || 0, attrs);
      return { id };
    } catch (err) {
      if (err.message.includes('UNIQUE constraint failed: product_variants.sku')) {
        throw new Error(`SKU "${finalSku}" already exists`);
      }
      throw err;
    }
  });

  handle('variants:update', ({ id, color, color_hex, size, sku, stock_qty, attributes }) => {
    const existing = db.prepare('SELECT id FROM product_variants WHERE id = ?').get(id);
    if (!existing) throw new Error('Variant not found');

    const variantRow = db.prepare(`
    SELECT pv.*, p.school_id FROM product_variants pv
    JOIN products p ON pv.product_id = p.id
    WHERE pv.id = ?
  `).get(id);
    const badge = attributes?.badge || (variantRow.school_id ? 'badged' : 'plain');
    const attrs = serializeVariantAttributes(attributes || { badge });
    const finalSku = sku?.trim() || variantRow.sku;

    try {
      db.prepare(`
      UPDATE product_variants
      SET color = ?, color_hex = ?, size = ?, sku = ?, stock_qty = ?, attributes = ?
      WHERE id = ?
    `).run(color || null, color_hex || null, size || null, finalSku, stock_qty || 0, attrs, id);
      return { ok: true };
    } catch (err) {
      if (err.message.includes('UNIQUE constraint failed: product_variants.sku')) {
        throw new Error(`SKU "${finalSku}" already exists`);
      }
      throw err;
    }
  });

  handle('variants:delete', (id) => {
    const variant = db.prepare('SELECT id FROM product_variants WHERE id = ?').get(id);
    if (!variant) throw new Error('Variant not found');
    const usedInSales = db.prepare('SELECT COUNT(*) as count FROM sale_items WHERE variant_id = ?').get(id);
    if (usedInSales.count > 0) {
      throw new Error('Cannot delete variant that has been sold. Consider marking product inactive instead.');
    }
    db.prepare('DELETE FROM product_variants WHERE id = ?').run(id);
    return { ok: true };
  });

  /** Bulk import: rows are validated completely before the transactional insert. */
  handle('products:importMapped', ({ rows }) => {
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('No import rows')

    const preparedRows = []
    const failed = []
    const seenBarcodes = new Set()
    const seenSkus = new Set()
    const findBarcode = db.prepare('SELECT id FROM products WHERE barcode = ?')
    const findSku = db.prepare('SELECT id FROM product_variants WHERE sku = ?')

    rows.forEach((input, index) => {
      const rowNumber = index + 2
      const row = input && typeof input === 'object' ? input : {}
      const errors = []
      const name = String(row.name || '').trim()
      if (!name) errors.push('Product name is required')

      const priceText = String(row.price ?? '').trim()
      const price = priceText ? Number(priceText) : NaN
      if (!priceText || !Number.isFinite(price) || price <= 0) {
        errors.push('Selling price must be greater than zero')
      }

      const costText = String(row.cost_price ?? '').trim()
      const costPrice = costText ? Number(costText) : 0
      if (!Number.isFinite(costPrice) || costPrice < 0) errors.push('Cost price must be zero or greater')

      let minimumSalePrice = null
      const minimumText = String(row.minimum_sale_price ?? '').trim()
      if (minimumText && Number.isFinite(price) && price > 0) {
        try {
          minimumSalePrice = normalizeMinimumSalePrice(minimumText, price)
        } catch (err) {
          errors.push(err.message)
        }
      }

      const stockText = String(row.stock_qty ?? '').trim()
      const stockQty = stockText ? Number(stockText) : 0
      if (!Number.isSafeInteger(stockQty) || stockQty < 0) {
        errors.push('Opening stock must be a whole number of zero or more')
      }

      const categoryId = String(row.category_id || '').trim()
      let normalizedCategory = null
      if (!categoryId) {
        errors.push('A leaf category is required')
      } else {
        try {
          assertProductCategoryLeaf(db, categoryId)
          normalizedCategory = normalizeProductCategory(categoryId, row.subcategory)
        } catch (err) {
          errors.push(`Category: ${err.message}`)
        }
      }

      const barcode = String(row.barcode || '').trim() || null
      const sku = String(row.sku || '').trim() || null
      if (barcode) {
        if (seenBarcodes.has(barcode)) errors.push('Barcode is duplicated in this import')
        else seenBarcodes.add(barcode)
        if (findBarcode.get(barcode)) errors.push('Barcode already exists')
      }
      if (sku) {
        if (seenSkus.has(sku)) errors.push('SKU is duplicated in this import')
        else seenSkus.add(sku)
        if (findSku.get(sku)) errors.push('SKU already exists')
      }

      if (errors.length) {
        failed.push({ row: rowNumber, name, error: errors.join('; ') })
        return
      }

      preparedRows.push({
        name,
        category_id: normalizedCategory.category_id,
        subcategory: normalizedCategory.subcategory,
        school_id: row.school_id || null,
        icon: row.icon || '📦',
        cost_price: costPrice,
        price,
        minimum_sale_price: minimumSalePrice,
        barcode,
        description: String(row.description || '').trim() || null,
        color: String(row.color || '').trim() || '—',
        color_hex: row.color_hex || null,
        size: String(row.size || '').trim() || '—',
        sku,
        stock_qty: stockQty,
      })
    })

    if (failed.length) return { imported: 0, failed }

    const runBatch = db.transaction(() => {
      for (const row of preparedRows) {
        const id = uuidv4()
        db.prepare(`
          INSERT INTO products (
            id, name, category_id, subcategory, school_id, icon, cost_price, price,
            minimum_sale_price, barcode, description
          )
          VALUES (?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          id,
          row.name,
          row.category_id,
          row.subcategory || null,
          row.school_id,
          row.icon,
          row.cost_price,
          row.price,
          row.minimum_sale_price,
          row.barcode,
          row.description
        )
        const badge = row.school_id ? 'badged' : 'plain'
        db.prepare(`
          INSERT INTO product_variants (id, product_id, color, color_hex, size, sku, stock_qty, attributes)
          VALUES (?,?,?,?,?,?,?,?)
        `).run(
          uuidv4(),
          id,
          row.color,
          row.color_hex,
          row.size,
          row.sku,
          row.stock_qty,
          serializeVariantAttributes({ badge })
        )
      }
    })

    try {
      runBatch()
    } catch (err) {
      if (String(err.message).includes('UNIQUE constraint failed')) {
        throw new Error('A barcode or SKU became unavailable during import. No products were imported.')
      }
      throw err
    }

    return { imported: preparedRows.length, failed: [] }
  })

  // ── Stock ──────────────────────────────────────────────────────────────────
  handle('stock:getAll', ({ include_inactive = false } = {}) => {
    const rows = db.prepare(`
      SELECT pv.*,
             p.name as product_name,
             p.price,
             p.minimum_sale_price,
             p.icon,
             p.barcode as product_barcode,
             p.category_id,
             p.subcategory,
             p.school_id,
             p.is_active,
             c.name as category_name,
             sch.name as school_name
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      JOIN categories c ON p.category_id = c.id
      LEFT JOIN categories sch ON p.school_id = sch.id
      WHERE (? = 1 OR p.is_active = 1)
      ORDER BY p.name, pv.color, pv.size
    `).all(include_inactive ? 1 : 0)
    return rows.map(enrichStockRow)
  })

  handle('stock:getLow', () => {
    return db.prepare(`
      SELECT pv.*, p.name as product_name, c.name as category_name
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      JOIN categories c ON p.category_id = c.id
      WHERE pv.stock_qty <= 5
      ORDER BY pv.stock_qty ASC
    `).all()
  })

  handle('stock:add', ({ variant_id, quantity, note } = {}, user) => {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number')
    db.prepare(
      'UPDATE product_variants SET stock_qty = stock_qty + ? WHERE id = ?'
    ).run(quantity, variant_id)
    db.prepare(
      'INSERT INTO stock_movements (id, variant_id, type, quantity, note, user_id) VALUES (?,?,?,?,?,?)'
    ).run(uuidv4(), variant_id, 'in', quantity, note || null, user.id)
    return { ok: true }
  })

  handle('stock:remove', ({ variant_id, quantity, note } = {}, user) => {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('Quantity must be a positive whole number')
    const variant = db.prepare('SELECT stock_qty FROM product_variants WHERE id = ?').get(variant_id)
    if (!variant) throw new Error('Variant not found')
    if (variant.stock_qty < quantity) throw new Error('Insufficient stock')
    db.prepare(
      'UPDATE product_variants SET stock_qty = stock_qty - ? WHERE id = ?'
    ).run(quantity, variant_id)
    db.prepare(
      'INSERT INTO stock_movements (id, variant_id, type, quantity, note, user_id) VALUES (?,?,?,?,?,?)'
    ).run(uuidv4(), variant_id, 'out', quantity, note || null, user.id)
    return { ok: true }
  })

  handle('stock:adjust', ({ variant_id, quantity, note } = {}, user) => {
    if (!Number.isSafeInteger(quantity)) throw new Error('Quantity must be a whole number')
    if (quantity === 0) throw new Error('Quantity must be non-zero');
    const isAdd = quantity > 0;
    const type = isAdd ? 'in' : 'out';
    const absQty = Math.abs(quantity);
    if (!isAdd) {
      const variant = db.prepare('SELECT stock_qty FROM product_variants WHERE id = ?').get(variant_id);
      if (!variant) throw new Error('Variant not found');
      if (variant.stock_qty < absQty) throw new Error('Insufficient stock');
    }
    db.prepare('UPDATE product_variants SET stock_qty = stock_qty + ? WHERE id = ?').run(quantity, variant_id);
    db.prepare(`
    INSERT INTO stock_movements (id, variant_id, type, quantity, note, user_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), variant_id, type, absQty, note || null, user.id);
    return { ok: true };
  });

  // ── Sales ──────────────────────────────────────────────────────────────────
  handle('sales:create', (payload = {}, user) => {
    const {
      client_id,
      client_name,
      items,
      payment_method,
      amount_paid,
      mpesa_ref,
      mpesa_transaction_id,
      card_ref,
    } = payload
    if (!Array.isArray(items) || items.length === 0) throw new Error('Sale must contain at least one item')
    if (!['cash', 'mpesa', 'card'].includes(payment_method)) throw new Error('Invalid payment method')

    const saleId = uuidv4()
    const sale = db.transaction(() => {
      const seenVariants = new Set()
      const preparedItems = items.map((item) => {
        if (!item || typeof item !== 'object') throw new Error('Sale item is invalid')
        const quantity = Number(item.quantity)
        const agreedPrice = Number(item.unit_price)
        if (!item.variant_id) throw new Error('Sale item variant is required')
        if (seenVariants.has(item.variant_id)) throw new Error('Each variant may only appear once in a sale')
        seenVariants.add(item.variant_id)
        if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('Sale item quantity must be a positive whole number')
        if (!Number.isFinite(agreedPrice) || agreedPrice <= 0) throw new Error('Agreed unit price must be greater than zero')

        const variant = db.prepare(`
          SELECT pv.stock_qty, pv.color, pv.size, p.id as product_id, p.name as product_name,
                 p.price as list_unit_price, p.minimum_sale_price, p.cost_price, p.is_active
          FROM product_variants pv
          JOIN products p ON pv.product_id = p.id
          WHERE pv.id = ?
        `).get(item.variant_id)
        if (!variant) throw new Error('Variant not found')
        if (!variant.is_active) throw new Error(`"${variant.product_name}" is inactive and cannot be sold`)
        if (variant.stock_qty < quantity) {
          throw new Error(`Insufficient stock for "${variant.product_name}" (have ${variant.stock_qty}, need ${quantity})`)
        }

        const listUnitPrice = Number(variant.list_unit_price)
        if (!Number.isFinite(listUnitPrice) || listUnitPrice <= 0) {
          throw new Error(`"${variant.product_name}" has no valid asking price`)
        }
        if (agreedPrice > listUnitPrice) {
          throw new Error(`Agreed price for "${variant.product_name}" cannot exceed its asking price`)
        }
        const minimumUnitPrice = variant.minimum_sale_price == null
          ? listUnitPrice
          : Number(variant.minimum_sale_price)
        if (!Number.isFinite(minimumUnitPrice) || minimumUnitPrice <= 0 || minimumUnitPrice > listUnitPrice) {
          throw new Error(`"${variant.product_name}" has an invalid minimum selling price`)
        }
        if (agreedPrice < minimumUnitPrice) {
          throw new Error(`Agreed price for "${variant.product_name}" cannot be below KES ${minimumUnitPrice.toLocaleString()}`)
        }

        const knownCost = Number(variant.cost_price)
        const totalPrice = agreedPrice * quantity
        if (!Number.isFinite(totalPrice)) throw new Error(`Sale total for "${variant.product_name}" is invalid`)
        return {
          variant_id: item.variant_id,
          product_name: variant.product_name,
          color: variant.color,
          size: variant.size,
          quantity,
          unit_price: agreedPrice,
          total_price: totalPrice,
          list_unit_price_at_sale: listUnitPrice,
          minimum_unit_price_at_sale: variant.minimum_sale_price == null ? null : minimumUnitPrice,
          cost_unit_price_at_sale: Number.isFinite(knownCost) && knownCost > 0 ? knownCost : null,
        }
      })

      const subtotal = preparedItems.reduce((sum, item) => sum + item.total_price, 0)
      const tax = 0
      const total = subtotal + tax
      const cashReceived = Number(amount_paid)
      if (payment_method === 'cash' && (!Number.isFinite(cashReceived) || cashReceived < total)) {
        throw new Error('Cash received must cover the sale total')
      }
      let verifiedMpesaPayment = null
      if (payment_method === 'mpesa') {
        if (!mpesa_transaction_id) throw new Error('Send and verify an M-Pesa STK prompt before completing this sale')
        verifiedMpesaPayment = db.prepare(`
          SELECT id, phone_number, amount, status, mpesa_receipt, provider_amount,
                 provider_phone, sale_id
          FROM mpesa_transactions WHERE id = ?
        `).get(mpesa_transaction_id)
        if (!verifiedMpesaPayment) throw new Error('Verified M-Pesa transaction was not found')
        if (verifiedMpesaPayment.status !== 'succeeded' || verifiedMpesaPayment.sale_id) {
          throw new Error('This M-Pesa payment is not available for sale confirmation')
        }
        if (
          Number(verifiedMpesaPayment.amount) !== total ||
          Number(verifiedMpesaPayment.provider_amount) !== total ||
          verifiedMpesaPayment.provider_phone !== verifiedMpesaPayment.phone_number ||
          !verifiedMpesaPayment.mpesa_receipt
        ) {
          throw new Error('Verified M-Pesa amount or payer details do not match this sale')
        }
      }
      const paid = payment_method === 'cash' ? cashReceived : total
      const change_given = payment_method === 'cash' ? cashReceived - total : 0
      const discount_total = preparedItems.reduce(
        (sum, item) => sum + (item.list_unit_price_at_sale - item.unit_price) * item.quantity,
        0
      )
      const receiptNo = generateReceiptNo(db)

      db.prepare(`
        INSERT INTO sales (id, receipt_no, client_id, client_name, subtotal, tax, total,
          payment_method, amount_paid, change_given, mpesa_ref, card_ref, served_by, pricing_source)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(saleId, receiptNo, client_id || null, client_name || 'Walk-in',
             subtotal, tax, total, payment_method, paid, change_given,
             payment_method === 'mpesa' ? verifiedMpesaPayment.mpesa_receipt : mpesa_ref || null,
             card_ref || null, user.id, 'captured')

      if (verifiedMpesaPayment) {
        db.prepare(`
          UPDATE mpesa_transactions
          SET status = 'confirmed', sale_id = ?, updated_at = datetime('now')
          WHERE id = ? AND status = 'succeeded' AND sale_id IS NULL
        `).run(saleId, verifiedMpesaPayment.id)
        db.prepare(`
          INSERT INTO mpesa_transaction_events (
            id, transaction_id, event_type, status, description, metadata_json
          ) VALUES (?, ?, 'sale_confirmed', 'confirmed', ?, ?)
        `).run(
          uuidv4(),
          verifiedMpesaPayment.id,
          `Shopkeeper confirmed payment for sale ${receiptNo}`,
          JSON.stringify({ sale_id: saleId, receipt_no: receiptNo, sale_total: total })
        )
      }

      const insertItem = db.prepare(`
        INSERT INTO sale_items (
          id, sale_id, variant_id, product_name, color, size, quantity, unit_price, total_price,
          list_unit_price_at_sale, minimum_unit_price_at_sale, cost_unit_price_at_sale
        )
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      `)
      const deductStock = db.prepare(
        'UPDATE product_variants SET stock_qty = stock_qty - ? WHERE id = ?'
      )
      const logMovement = db.prepare(
        'INSERT INTO stock_movements (id, variant_id, type, quantity, note, user_id) VALUES (?,?,?,?,?,?)'
      )

      for (const savedItem of preparedItems) {
        insertItem.run(
          uuidv4(),
          saleId,
          savedItem.variant_id,
          savedItem.product_name,
          savedItem.color,
          savedItem.size,
          savedItem.quantity,
          savedItem.unit_price,
          savedItem.total_price,
          savedItem.list_unit_price_at_sale,
          savedItem.minimum_unit_price_at_sale,
          savedItem.cost_unit_price_at_sale
        )
        deductStock.run(savedItem.quantity, savedItem.variant_id)
        logMovement.run(uuidv4(), savedItem.variant_id, 'sale', savedItem.quantity, `Sale ${receiptNo}`, user.id)
      }
      return {
        receipt_no: receiptNo,
        subtotal,
        tax,
        total,
        amount_paid: paid,
        change_given,
        discount_total,
        mpesa_transaction_id: verifiedMpesaPayment?.id || null,
        items: preparedItems.map(({ cost_unit_price_at_sale, ...item }) => item),
      }
    })

    const result = sale()
    const saved = db.prepare('SELECT created_at FROM sales WHERE id = ?').get(saleId)
    return { id: saleId, ...result, created_at: saved?.created_at || null }
  })

  handle('sales:getToday', () => {
    const today = new Date().toISOString().split('T')[0]
    return db.prepare(`
      SELECT s.*, u.name as served_by_name
      FROM sales s
      LEFT JOIN users u ON s.served_by = u.id
      WHERE date(s.created_at) = ? AND s.status = 'completed'
      ORDER BY s.created_at DESC
    `).all(today)
  })

  handle('sales:getAll', (filters = {}) => {
    let query = `
      SELECT DISTINCT s.*, u.name as served_by_name,
             COALESCE((
               SELECT SUM((si.list_unit_price_at_sale - si.unit_price) * si.quantity)
               FROM sale_items si
               WHERE si.sale_id = s.id AND si.list_unit_price_at_sale IS NOT NULL
             ), 0) as discount_total,
             COALESCE((
               SELECT SUM(si.list_unit_price_at_sale * si.quantity)
               FROM sale_items si
               WHERE si.sale_id = s.id AND si.list_unit_price_at_sale IS NOT NULL
             ), 0) as list_total
      FROM sales s
      LEFT JOIN users u ON s.served_by = u.id
      LEFT JOIN sale_items si ON si.sale_id = s.id
      WHERE 1=1
    `
    const params = []
    if (filters.from) { query += " AND date(s.created_at, '+3 hours') >= date(?)"; params.push(filters.from) }
    if (filters.to)   { query += " AND date(s.created_at, '+3 hours') <= date(?)"; params.push(filters.to) }
    // Search is handled client-side on SalesPage (receipt, client, amount).
    query += ' ORDER BY s.created_at DESC LIMIT 200'
    return db.prepare(query).all(...params)
  })

  handle('sales:getById', (id) => {
    const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id)
    if (!sale) throw new Error('Sale not found')
    sale.items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id)
    sale.mpesa_transaction = db.prepare(`
      SELECT id, merchant_request_id, checkout_request_id, phone_number, amount, status,
             result_code, result_description, mpesa_receipt, transaction_date,
             provider_phone, provider_amount
      FROM mpesa_transactions WHERE sale_id = ?
    `).get(id) || null
    sale.mpesa_events = sale.mpesa_transaction
      ? db.prepare(`
          SELECT event_type, status, description, metadata_json, created_at
          FROM mpesa_transaction_events
          WHERE transaction_id = ?
          ORDER BY created_at, rowid
        `).all(sale.mpesa_transaction.id).map((event) => ({
          ...event,
          metadata: event.metadata_json ? JSON.parse(event.metadata_json) : null,
          metadata_json: undefined,
        }))
      : []
    return sale
  })

  handle('sales:getSummary', ({ from, to } = {}) => {
    const today = new Date().toISOString().split('T')[0]
    const f = from || today
    const t = to || today
    return db.prepare(`
      SELECT
        COUNT(*)            as transaction_count,
        SUM(total)          as total_revenue,
        SUM(subtotal)       as total_subtotal,
        AVG(total)          as avg_transaction,
        payment_method,
        COUNT(*) as method_count
      FROM sales
      WHERE date(created_at) BETWEEN ? AND ? AND status = 'completed'
      GROUP BY payment_method
    `).all(f, t)
  })

  handle('sales:void', (arg, user) => {
    const id = typeof arg === 'string' ? arg : arg?.id
    if (!id) throw new Error('Sale id required')
    const sale = db.prepare('SELECT id, receipt_no, status FROM sales WHERE id = ?').get(id)
    if (!sale) throw new Error('Sale not found')
    if (sale.status === 'voided') throw new Error('Sale is already voided')

    const items = db.prepare(
      'SELECT variant_id, quantity FROM sale_items WHERE sale_id = ?'
    ).all(id)
    const mpesaTransaction = db.prepare(
      'SELECT id FROM mpesa_transactions WHERE sale_id = ?'
    ).get(id)

    const runVoid = db.transaction(() => {
      db.prepare("UPDATE sales SET status = 'voided' WHERE id = ?").run(id)
      if (mpesaTransaction) {
        db.prepare(`
          INSERT INTO mpesa_transaction_events (
            id, transaction_id, event_type, status, description, metadata_json
          ) VALUES (?, ?, 'sale_voided', 'voided', ?, ?)
        `).run(
          uuidv4(),
          mpesaTransaction.id,
          `Admin voided sale ${sale.receipt_no}; M-Pesa refund is not initiated by the POS`,
          JSON.stringify({ sale_id: id, receipt_no: sale.receipt_no })
        )
      }
      const restore = db.prepare(
        'UPDATE product_variants SET stock_qty = stock_qty + ? WHERE id = ?'
      )
      const log = db.prepare(
        'INSERT INTO stock_movements (id, variant_id, type, quantity, note, user_id) VALUES (?,?,?,?,?,?)'
      )
      for (const item of items) {
        if (!item.variant_id) continue
        restore.run(item.quantity, item.variant_id)
        log.run(
          uuidv4(),
          item.variant_id,
          'in',
          item.quantity,
          `Void ${sale.receipt_no}`,
          user.id
        )
      }
    })
    runVoid()
    return { ok: true }
  })

  // ── Clients ────────────────────────────────────────────────────────────────
  handle('clients:getAll', (search) => {
    if (search) {
      return db.prepare(
        "SELECT * FROM clients WHERE name LIKE ? OR phone LIKE ? ORDER BY name"
      ).all(`%${search}%`, `%${search}%`)
    }
    return db.prepare('SELECT * FROM clients ORDER BY name').all()
  })

  handle('clients:getById', (id) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id)
    if (!client) throw new Error('Client not found')
    return client
  })

  handle('clients:create', ({ name, phone, school, notes }) => {
    const id = uuidv4()
    db.prepare(
      'INSERT INTO clients (id, name, phone, school, notes) VALUES (?,?,?,?,?)'
    ).run(id, name, phone || null, school || null, notes || null)
    return { id }
  })

  handle('clients:update', ({ id, name, phone, school, notes }) => {
    db.prepare(`
      UPDATE clients SET name=?, phone=?, school=?, notes=?, updated_at=datetime('now') WHERE id=?
    `).run(name, phone || null, school || null, notes || null, id)
    return { ok: true }
  })

  // ── Users ──────────────────────────────────────────────────────────────────
  handle('users:getAll', () => {
    return db.prepare(
      `SELECT id, name, username, role, is_active, created_at, deleted_at
       FROM users
       WHERE COALESCE(hidden_from_ui, 0) = 0
       ORDER BY role, name`
    ).all()
  })

  handle('users:create', ({ name, username, pin, role } = {}) => {
    if (!isValidPin(pin)) throw new Error('PIN must contain 6 to 12 digits')
    if (!['admin', 'shopkeeper'].includes(role)) throw new Error('Invalid user role')
    const id = uuidv4()
    db.prepare(
      'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?,?,?,?,?)'
    ).run(id, name, username, hashPin(pin), role)
    return { id }
  })

  handle('users:update', ({ id, name, username, role, pin, is_active } = {}, user) => {
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
    if (!existing) throw new Error('User not found')

    const finalName = name ?? existing.name
    const finalUsername = username ?? existing.username
    const finalRole = role ?? existing.role
    const finalActive = is_active !== undefined ? is_active : existing.is_active

    if (user.id === id && finalActive === 0) {
      throw new Error('You cannot deactivate your own account')
    }

    if (pin) {
      if (!isValidPin(pin)) throw new Error('PIN must contain 6 to 12 digits')
      db.prepare(
        "UPDATE users SET name=?, username=?, role=?, pin_hash=?, is_active=?, updated_at=datetime('now') WHERE id=?"
      ).run(finalName, finalUsername, finalRole, hashPin(pin), finalActive, id)
    } else {
      db.prepare(
        "UPDATE users SET name=?, username=?, role=?, is_active=?, updated_at=datetime('now') WHERE id=?"
      ).run(finalName, finalUsername, finalRole, finalActive, id)
    }
    return { ok: true }
  })

  const parseUserAction = (arg) => {
    if (typeof arg === 'string') return { id: arg }
    if (arg && typeof arg === 'object') return { id: arg.id }
    return { id: null }
  }

  handle('users:delete', (arg, user) => {
    const { id } = parseUserAction(arg)
    if (!id) throw new Error('User id required')
    if (id === user.id) {
      throw new Error('You cannot delete your own account')
    }
    const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(id)
    if (!targetUser) throw new Error('User not found')
    db.prepare(
      "UPDATE users SET is_active = 0, deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    ).run(id)
    return { ok: true }
  })

  handle('users:restore', (id) => {
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id)
    if (!user) throw new Error('User not found')
    db.prepare(
      "UPDATE users SET is_active = 1, deleted_at = NULL, hidden_from_ui = 0, updated_at = datetime('now') WHERE id = ?"
    ).run(id)
    return { ok: true }
  })

  handle('users:removeFromUi', (id) => {
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id)
    if (!user) throw new Error('User not found')
    db.prepare(
      "UPDATE users SET is_active = 0, deleted_at = COALESCE(deleted_at, datetime('now')), hidden_from_ui = 1, updated_at = datetime('now') WHERE id = ?"
    ).run(id)
    return { ok: true }
  })

  // ── Reports ────────────────────────────────────────────────────────────────
  handle('reports:daily', (date) => {
    const d = date || new Date().toISOString().split('T')[0]
    const summary = db.prepare(`
      SELECT COUNT(*) as transactions, SUM(total) as revenue, SUM(change_given) as change_given
      FROM sales WHERE date(created_at) = ? AND status = 'completed'
    `).get(d)
    const byMethod = db.prepare(`
      SELECT payment_method, COUNT(*) as count, SUM(total) as total
      FROM sales WHERE date(created_at) = ? AND status = 'completed'
      GROUP BY payment_method
    `).all(d)
    const topItems = db.prepare(`
      SELECT si.product_name, SUM(si.quantity) as qty_sold, SUM(si.total_price) as revenue
      FROM sale_items si JOIN sales s ON si.sale_id = s.id
      WHERE date(s.created_at) = ? AND s.status = 'completed'
      GROUP BY si.product_name ORDER BY qty_sold DESC LIMIT 10
    `).all(d)
    return { summary, byMethod, topItems }
  })

  handle('reports:inventorySummary', () => {
    return db.prepare(`
      SELECT COALESCE(SUM(pv.stock_qty * p.cost_price), 0) as inventory_value,
             COALESCE(SUM(pv.stock_qty), 0) as units
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      WHERE p.is_active = 1
    `).get()
  })

  handle('reports:salesByCategory', ({ from, to } = {}) => {
    const today = new Date().toISOString().split('T')[0]
    const f = from || today
    const t = to || today
    return db.prepare(`
      SELECT COALESCE(c.name, 'Uncategorized') as category,
             SUM(si.total_price) as revenue
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN product_variants pv ON si.variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE date(s.created_at) BETWEEN date(?) AND date(?) AND s.status = 'completed'
      GROUP BY c.name
      ORDER BY revenue DESC
    `).all(f, t)
  })

  const shopDate = (column) => `date(${column}, '+3 hours')`

  handle('reports:manager', ({ from, to, pricingVerifiedOnly = false } = {}) => {
    const today = new Date().toISOString().split('T')[0]
    const f = from || today
    const t = to || f
    const saleDay = shopDate('s.created_at')
    const pricingFilter = pricingVerifiedOnly
      ? " AND s.pricing_source IN ('captured','admin_verified')"
      : ''

    const totals = db.prepare(`
      SELECT COUNT(*) as transactions,
             COALESCE(SUM(total), 0) as revenue,
             COALESCE(AVG(total), 0) as avg_sale
      FROM sales s
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
    `).get(f, t)

    const items = db.prepare(`
      SELECT COALESCE(SUM(si.quantity), 0) as items_sold
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
    `).get(f, t)

    const voids = db.prepare(`
      SELECT COUNT(*) as voided
      FROM sales s
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'voided'${pricingFilter}
    `).get(f, t)

    const byDay = db.prepare(`
      SELECT ${saleDay} as day, COUNT(*) as transactions, COALESCE(SUM(total), 0) as revenue
      FROM sales s
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
      GROUP BY day
      ORDER BY day
    `).all(f, t)

    const byMethod = db.prepare(`
      SELECT payment_method, COUNT(*) as count, COALESCE(SUM(total), 0) as revenue
      FROM sales s
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
      GROUP BY payment_method
      ORDER BY revenue DESC
    `).all(f, t)

    const byCategory = db.prepare(`
      SELECT COALESCE(c.name, 'Uncategorized') as category,
             COALESCE(SUM(si.total_price), 0) as revenue,
             COALESCE(SUM(si.quantity), 0) as qty
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN product_variants pv ON si.variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
      GROUP BY c.name
      ORDER BY revenue DESC
    `).all(f, t)

    const topProducts = db.prepare(`
      SELECT si.product_name,
             COALESCE(SUM(si.quantity), 0) as qty,
             COALESCE(SUM(si.total_price), 0) as revenue
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
      GROUP BY si.product_name
      ORDER BY revenue DESC
    `).all(f, t)

    const restock = db.prepare(`
      SELECT p.name as product_name, pv.color, pv.size,
             SUM(si.quantity) as sold,
             pv.stock_qty as on_hand
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN product_variants pv ON si.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
      GROUP BY pv.id
      HAVING sold >= 3 AND on_hand <= 5
      ORDER BY sold DESC, on_hand ASC
      LIMIT 8
    `).all(f, t)

    const pricing = db.prepare(`
      SELECT COALESCE(SUM(si.quantity), 0) as total_units,
             COALESCE(SUM(CASE WHEN si.list_unit_price_at_sale IS NOT NULL THEN si.quantity ELSE 0 END), 0) as price_known_units,
             COALESCE(SUM(CASE WHEN si.list_unit_price_at_sale IS NOT NULL
               THEN (si.list_unit_price_at_sale - si.unit_price) * si.quantity ELSE 0 END), 0) as discount_total,
             COALESCE(SUM(CASE WHEN si.cost_unit_price_at_sale IS NOT NULL THEN si.quantity ELSE 0 END), 0) as cost_known_units,
             COALESCE(SUM(CASE WHEN si.cost_unit_price_at_sale IS NOT NULL
               THEN (si.unit_price - si.cost_unit_price_at_sale) * si.quantity ELSE 0 END), 0) as known_gross_profit
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE ${saleDay} BETWEEN date(?) AND date(?) AND s.status = 'completed'${pricingFilter}
    `).get(f, t)

    return {
      from: f,
      to: t,
      totals: {
        transactions: Number(totals?.transactions) || 0,
        revenue: Number(totals?.revenue) || 0,
        avg_sale: Number(totals?.avg_sale) || 0,
        items_sold: Number(items?.items_sold) || 0,
        voided: Number(voids?.voided) || 0,
      },
      pricing: {
        total_units: Number(pricing?.total_units) || 0,
        price_known_units: Number(pricing?.price_known_units) || 0,
        discount_total: Number(pricing?.discount_total) || 0,
        cost_known_units: Number(pricing?.cost_known_units) || 0,
        known_gross_profit: Number(pricing?.known_gross_profit) || 0,
      },
      byDay,
      byMethod,
      byCategory,
      topProducts,
      restock,
    }
  })

  handle('reports:movements', ({ from, to, limit } = {}) => {
    const today = new Date().toISOString().split('T')[0]
    const f = from || today
    const t = to || f
    const cap = Math.min(Math.max(Number(limit) || 200, 1), 500)
    return db.prepare(`
      SELECT sm.id, sm.type, sm.quantity, sm.note, sm.created_at,
             p.name as product_name, pv.color, pv.size,
             u.name as user_name
      FROM stock_movements sm
      JOIN product_variants pv ON sm.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN users u ON sm.user_id = u.id
      WHERE ${shopDate('sm.created_at')} BETWEEN date(?) AND date(?)
      ORDER BY sm.created_at DESC
      LIMIT ?
    `).all(f, t, cap)
  })

  handle('reports:itemsSoldInRange', ({ from, to } = {}) => {
    const today = new Date().toISOString().split('T')[0]
    const f = from || today
    const t = to || today
    return db.prepare(`
      SELECT COALESCE(SUM(si.quantity), 0) as items_sold
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE date(s.created_at) BETWEEN date(?) AND date(?) AND s.status = 'completed'
    `).get(f, t)
  })

  // ── POS favorites (pinned variants) ────────────────────────────────────────
  handle('favorites:list', () => {
    const rows = db.prepare(`
      SELECT pv.*, p.name as product_name, p.price, p.minimum_sale_price, p.icon, p.barcode as product_barcode,
             p.subcategory, p.school_id, p.category_id, c.name as category_name, f.sort_order
      FROM pos_favorites f
      JOIN product_variants pv ON f.variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      JOIN categories c ON p.category_id = c.id
      WHERE p.is_active = 1
      ORDER BY f.sort_order ASC, f.created_at ASC
    `).all()
    return rows.map(enrichStockRow)
  })

  handle('favorites:add', ({ variant_id }) => {
    if (!variant_id) throw new Error('variant_id required')
    const v = db.prepare('SELECT id FROM product_variants WHERE id = ?').get(variant_id)
    if (!v) throw new Error('Variant not found')
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM pos_favorites').get()
    db.prepare('INSERT OR IGNORE INTO pos_favorites (variant_id, sort_order) VALUES (?, ?)').run(
      variant_id,
      (maxSort?.m || 0) + 1
    )
    return { ok: true }
  })

  handle('favorites:remove', ({ variant_id }) => {
    db.prepare('DELETE FROM pos_favorites WHERE variant_id = ?').run(variant_id)
    return { ok: true }
  })

  // ── Print ──────────────────────────────────────────────────────────────────
  const {
    DEFAULT_PRINTER_CONFIG,
    checkThermalPrinter,
    normalizePrinterConfig,
    printThermalReceipt,
  } = require('./printReceipt')
  const getPrinterConfig = () => {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('thermal_printer')
    return row ? normalizePrinterConfig(JSON.parse(row.value)) : { ...DEFAULT_PRINTER_CONFIG }
  }

  handle('print:config:get', () => getPrinterConfig())
  handle('print:config:save', (value) => {
    const config = normalizePrinterConfig(value)
    db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES ('thermal_printer', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(JSON.stringify(config))
    return config
  })
  handle('print:connection:test', async (value) => {
    const config = normalizePrinterConfig(value == null ? getPrinterConfig() : value)
    return { ...await checkThermalPrinter(config), host: config.host, port: config.port }
  })
  handle('print:receipt', async (receiptData) => {
    const result = await printThermalReceipt(receiptData, getPrinterConfig())
    console.log('🖨️ Print:', receiptData?.receipt_no, result)
    return result
  })
  handle('print:test', async ({ config: requestedConfig, businessProfile } = {}) => {
    const config = requestedConfig == null ? getPrinterConfig() : normalizePrinterConfig(requestedConfig)
    return printThermalReceipt({
      receipt_no: 'PRINTER-TEST',
      created_at: new Date().toISOString(),
      customerName: 'Printer setup test',
      method: 'cash',
      subtotal: 100,
      tax: 0,
      total: 100,
      items: [{ product_name: 'Test print', quantity: 1, unit_price: 100, total_price: 100 }],
      businessProfile,
    }, config)
  })

  // ── Sync ───────────────────────────────────────────────────────────────────
  handle('sync:online', () => {
    const https = require('https')
    return new Promise((resolve) => {
      https.get('https://8.8.8.8', () => resolve(true)).on('error', () => resolve(false))
    })
  })

  handle('sync:status', () => {
    const pending = db.prepare(
      "SELECT COUNT(*) as count FROM sync_log WHERE status = 'pending'"
    ).get()
    const last = db.prepare(
      "SELECT * FROM sync_log WHERE status = 'success' ORDER BY synced_at DESC LIMIT 1"
    ).get()
    return { pending_count: pending.count, last_sync: last?.synced_at || null }
  })

  return mpesaGateway
}

// ── Receipt number generator ──────────────────────────────────────────────────
function generateReceiptNo(db) {
  let num = 1
  const last = db.prepare(
    "SELECT receipt_no FROM sales ORDER BY receipt_no DESC LIMIT 1"
  ).get()

  if (last && last.receipt_no.includes('-')) {
    num = parseInt(last.receipt_no.split('-')[1] || '0') + 1
  }

  let receiptNo = 'MU-' + String(num).padStart(6, '0')

  while (db.prepare('SELECT id FROM sales WHERE receipt_no = ?').get(receiptNo)) {
    num++
    receiptNo = 'MU-' + String(num).padStart(6, '0')
  }

  return receiptNo
}