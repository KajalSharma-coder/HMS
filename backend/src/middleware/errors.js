function notFound(req, res) { res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` }) }
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error)
  const status = error.status || (['ValidationError', 'CastError'].includes(error.name) ? 400 : 500)
  if (process.env.NODE_ENV !== 'production') console.error(error)
  res.status(status).json({
    success: false,
    ...(req.requestId ? { requestId: req.requestId } : {}),
    message: status >= 500 ? 'An unexpected server error occurred' : error.message,
  })
}
module.exports = { notFound, errorHandler }
