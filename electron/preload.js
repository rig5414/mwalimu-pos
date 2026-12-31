/**
 * preload.js — the secure bridge
 *
 * This file runs in a privileged context with access to Node APIs,
 * but exposes ONLY a safe, controlled API to the React renderer.
 *
 * The renderer calls window.api.xxx() — never require() or fs directly.
 */

const { contextBridge, ipcRenderer } = require('electron')

// ─── Helper ──────────────────────────────────────────────────────────────────
const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload)

// ─── Exposed API ─────────────────────────────────────────────────────────────
contextBridge.exposeInMainWorld('api', {

  // ── Auth ──────────────────────────────────────────────────────────────────
  auth: {
    getSetupStatus: ()        => invoke('auth:getSetupStatus'),
    bootstrap: (data)          => invoke('auth:bootstrap', data),
    recoverAdmin: (data)       => invoke('auth:recoverAdmin', data),
    rotateRecoveryCode: ()     => invoke('auth:rotateRecoveryCode'),
    login:  (creds)            => invoke('auth:login', creds),
    logout: ()                 => invoke('auth:logout'),
  },

  // ── Products / Categories ─────────────────────────────────────────────────
  products: {
    getAll:       (filters) => invoke('products:getAll', filters),
    getById:      (id)      => invoke('products:getById', id),
    getByBarcode: (barcode) => invoke('products:getByBarcode', barcode),
    create:       (data)    => invoke('products:create', data),
    update:       (data)    => invoke('products:update', data),
    delete:       (id)      => invoke('products:delete', id),    // admin only
    importMapped: (data)    => invoke('products:importMapped', data),
  },

  categories: {
    getAll:      ()     => invoke('categories:getAll'),
    getTree:     ()     => invoke('categories:getTree'),
    getLeaves:   ()     => invoke('categories:getLeaves'),
    getProductLeaves: () => invoke('categories:getProductLeaves'),
    getBrowseTree: (filters) => invoke('categories:getBrowseTree', filters),
    create:      (data) => invoke('categories:create', data),
    update:      (data) => invoke('categories:update', data),
    delete:      (id)   => invoke('categories:delete', id),
    uploadIcon:  (data) => invoke('categories:uploadIcon', data),
    getIcon:     (data) => invoke('categories:getIcon', data),
    deleteIcon:  (data) => invoke('categories:deleteIcon', data),
  },

  // ── Stock ─────────────────────────────────────────────────────────────────
  stock: {
    getAll:       (filters) => invoke('stock:getAll', filters),
    addStock:     (data)    => invoke('stock:add', data),       // shopkeeper + admin
    removeStock:  (data)    => invoke('stock:remove', data),    // admin only
    getLowStock:  ()        => invoke('stock:getLow'),
  },

  // ── Sales ─────────────────────────────────────────────────────────────────
  sales: {
    create:     (data)    => invoke('sales:create', data),
    getAll:     (filters) => invoke('sales:getAll', filters),
    getById:    (id)      => invoke('sales:getById', id),
    getToday:   ()        => invoke('sales:getToday'),
    getSummary: (range)   => invoke('sales:getSummary', range),
    void:       (id)      => invoke('sales:void', id),          // admin only
  },

  // ── M-Pesa STK and transaction audit ──────────────────────────────────────
  mpesa: {
    getConfig:      ()        => invoke('mpesa:config'),
    initiate:       (data)    => invoke('mpesa:initiate', data),
    getTransaction: (id)      => invoke('mpesa:getTransaction', id),
    getAudit:       ()        => invoke('mpesa:getAudit'),
  },

  // ── Clients ───────────────────────────────────────────────────────────────
  clients: {
    getAll:   (search) => invoke('clients:getAll', search),
    getById:  (id)     => invoke('clients:getById', id),
    create:   (data)   => invoke('clients:create', data),
    update:   (data)   => invoke('clients:update', data),
  },

  // ── Users (admin only) ────────────────────────────────────────────────────
  users: {
    getAll:       ()     => invoke('users:getAll'),
    create:       (data) => invoke('users:create', data),
    update:       (data) => invoke('users:update', data),
    delete:       (payload) => invoke('users:delete', typeof payload === 'string' ? { id: payload } : payload),
    restore:      (id)   => invoke('users:restore', id),
    removeFromUi: (id)   => invoke('users:removeFromUi', id),
  },

  // ── Printing ──────────────────────────────────────────────────────────────
  print: {
    receipt:        (data) => invoke('print:receipt', data),
    getConfig:      ()     => invoke('print:config:get'),
    saveConfig:     (data) => invoke('print:config:save', data),
    testConnection: (data) => invoke('print:connection:test', data),
    testPage:       (data) => invoke('print:test', data),
  },

  // ── Sync (cloud backup) ───────────────────────────────────────────────────
  sync: {
    push:       ()   => invoke('sync:push'),
    pull:       ()   => invoke('sync:pull'),
    getStatus:  ()   => invoke('sync:status'),
    isOnline:   ()   => invoke('sync:online'),
  },

  // ── Reports ───────────────────────────────────────────────────────────────
  reports: {
    dailySummary:   (date)  => invoke('reports:daily', date),
    stockReport:    ()      => invoke('reports:stock'),
    salesByCategory: (range) => invoke('reports:salesByCategory', range),
    inventorySummary: ()   => invoke('reports:inventorySummary'),
    itemsSoldInRange: (range) => invoke('reports:itemsSoldInRange', range),
    manager: (range) => invoke('reports:manager', range),
    movements: (range) => invoke('reports:movements', range),
  },

  // ── POS pinned favorites ───────────────────────────────────────────────────
  favorites: {
    list:   ()              => invoke('favorites:list'),
    add:    (variant_id)     => invoke('favorites:add', { variant_id }),
    remove: (variant_id)     => invoke('favorites:remove', { variant_id }),
  },

})
