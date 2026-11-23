const CMP = { '=': '=', '<>': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const ARITH = { '+': '+', '-': '-', '*': '*', '/': '/', '%': '%', div: '/' }

function quoteIdent (name) {
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) throw new Error(`Invalid property name: ${name}`)
  return name.split('.').map(p => `"${p}"`).join('.')
}

export function cql2sql (query, opts = {}) {
  const params = []
  const ident = opts.mapProp || quoteIdent
  const ph = v => { params.push(v); return opts.placeholder ? opts.placeholder(params.length) : '?' }

  const isOp = n => n && typeof n === 'object' && !Array.isArray(n) && typeof n.op === 'string'

  function expr (n) {
    if (Array.isArray(n)) throw new Error('Unexpected array')
    if (n === null || typeof n !== 'object') return ph(n) // literal
    if (n.property !== undefined) return ident(n.property)
    if (n.timestamp !== undefined) return ph(n.timestamp)
    if (n.date !== undefined) return ph(n.date)
    if (n.bbox) return ph(JSON.stringify(n.bbox))
    if ((n.type && n.coordinates) || n.type === 'GeometryCollection') return `ST_GeomFromGeoJSON(${ph(JSON.stringify(n))})`
    if (isOp(n)) return op(n)
    throw new Error('Unsupported node: ' + JSON.stringify(n))
  }

  function op (n) {
    const a = n.args || []
    const o = n.op.toLowerCase()
    switch (o) {
      case 'and': case 'or':
        return '(' + a.map(op_ => expr(op_)).join(` ${o.toUpperCase()} `) + ')'
      case 'not': return `(NOT ${expr(a[0])})`
      case '=': case '<>': case '<': case '<=': case '>': case '>=':
        return `(${expr(a[0])} ${CMP[o]} ${expr(a[1])})`
      case '+': case '-': case '*': case '/': case '%': case 'div':
        return `(${expr(a[0])} ${ARITH[o]} ${expr(a[1])})`
      case '^': return `POWER(${expr(a[0])}, ${expr(a[1])})`
      case 'isnull': return `(${expr(a[0])} IS NULL)`
      case 'like': return `(${expr(a[0])} LIKE ${expr(a[1])})`
      case 'between':
        return `(${expr(a[0])} BETWEEN ${expr(a[1])} AND ${expr(a[2])})`
      case 'in':
        if (!Array.isArray(a[1]) || !a[1].length) throw new Error('IN needs non-empty list')
        return `(${expr(a[0])} IN (${a[1].map(expr).join(', ')}))`
      case 'casei': return `LOWER(${expr(a[0])})`
      case 'accenti': return `UNACCENT(${expr(a[0])})`
      case 'a_contains': return `(${expr(a[0])} @> ${expr(a[1])})`
      case 'a_containedby': return `(${expr(a[0])} <@ ${expr(a[1])})`
      case 'a_overlaps': return `(${expr(a[0])} && ${expr(a[1])})`
      case 'a_equals': return `(${expr(a[0])} = ${expr(a[1])})`
      case 's_intersects': case 's_equals': case 's_disjoint': case 's_touches':
      case 's_within': case 's_overlaps': case 's_crosses': case 's_contains':
        return `ST_${o.slice(2).replace(/^./, c => c.toUpperCase())}(${expr(a[0])}, ${expr(a[1])})`
      default:
        throw new Error(`Unsupported operator: ${n.op}`)
    }
  }

  return { sql: expr(query), params }
}
