const ADMIN_ONLY_CHANNELS = new Set([
  'categories:list', 'categories:create', 'categories:update', 'categories:delete',
  'categories:uploadIcon', 'categories:deleteIcon',
  'products:update', 'products:delete', 'products:importMapped',
  'variants:list', 'variants:create', 'variants:update', 'variants:delete',
  'stock:remove', 'stock:adjust',
  'sales:getToday', 'sales:getAll', 'sales:getById', 'sales:getSummary', 'sales:void',
  'users:getAll', 'users:create', 'users:update', 'users:delete', 'users:restore',
  'users:removeFromUi',
  'auth:rotateRecoveryCode',
  'reports:daily', 'reports:inventorySummary', 'reports:salesByCategory',
  'reports:manager', 'reports:movements', 'reports:itemsSoldInRange',
  'mpesa:getAudit',
  'print:config:get', 'print:config:save', 'print:connection:test', 'print:test',
  'sync:online', 'sync:status', 'sync:push', 'sync:pull',
])

function getRequiredRole(channel) {
  return ADMIN_ONLY_CHANNELS.has(channel) ? 'admin' : null
}

module.exports = { getRequiredRole }
