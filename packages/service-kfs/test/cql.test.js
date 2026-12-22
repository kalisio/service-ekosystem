import { describe, it, expect } from 'vitest'
import { convertQuery } from '../src/utils.convert.js'

const property = { property: 'state' }
const date = '2026-01-01T00:00:00.000Z'
const polygon = { type: 'Polygon', coordinates: [[[1, 43], [2, 43], [2, 44], [1, 44], [1, 43]]] }

// Features services store feature properties in a nested object, others at root level
describe.each([
  { title: 'nested properties', options: { properties: true }, key: 'properties.state' },
  { title: 'root properties', options: { properties: false }, key: 'state' }
])('cql conversion with $title', ({ options, key }) => {
  const convert = (filter) => convertQuery({ filter }, options)

  it('targets the same property as a simple filter', () => {
    expect(convertQuery({ state: 'opened' }, options)).toEqual({ [key]: 'opened' })
    expect(convert({ op: 'eq', args: [property, 'opened'] })).toEqual({ [key]: { $eq: 'opened' } })
  })

  it('converts comparison expressions', () => {
    for (const op of ['lt', 'gt', 'lte', 'gte']) {
      expect(convert({ op, args: [property, 1] })).toEqual({ [key]: { [`$${op}`]: 1 } })
    }
    expect(convert({ op: 'between', args: [property, 1, 2] })).toEqual({ [key]: { $gte: 1, $lte: 2 } })
    expect(convert({ op: 'in', args: [property, ['opened', 'closed']] })).toEqual({ [key]: { $in: ['opened', 'closed'] } })
  })

  it('converts is null and like expressions', () => {
    expect(convert({ op: 'isNull', args: [property] })).toEqual({ [key]: { $eq: null } })
    expect(convert({ op: 'like', args: [property, 'open%'] })).toEqual({ [key]: { $regex: '^open.*$' } })
  })

  it('converts text expressions', () => {
    expect(convert('state IS NULL')).toEqual({ [key]: { $eq: null } })
    expect(convert('state IS NOT NULL')).toEqual({ [key]: { $not: { $eq: null } } })
    expect(convert('state LIKE \'open%\'')).toEqual({ [key]: { $regex: '^open.*$' } })
  })

  it('converts temporal expressions', () => {
    expect(convert({ op: 't_before', args: [property, date] })[key].$lt.toISOString()).toBe(date)
    expect(convert({ op: 't_after', args: [property, date] })[key].$gt.toISOString()).toBe(date)
    expect(Object.keys(convert({ op: 't_during', args: [property, [date, date]] })[key])).toEqual(['$gte', '$lte'])
  })

  it('converts nested logical expressions', () => {
    const eq = { op: 'eq', args: [property, 'opened'] }
    expect(convert({ op: 'and', args: [{ op: 'or', args: [eq] }, { op: 'not', args: [eq] }] })).toEqual({
      $and: [{ $or: [{ [key]: { $eq: 'opened' } }] }, { [key]: { $not: { $eq: 'opened' } } }]
    })
  })

  it('keeps reserved properties at root level', () => {
    expect(Object.keys(convert({ op: 't_after', args: [{ property: 'time' }, date] }))).toEqual(['time'])
    expect(convert({ op: 's_intersects', args: [{ property: 'geometry' }, polygon] }))
      .toEqual({ geometry: { $geoIntersects: { $geometry: polygon } } })
  })

  it('rejects expressions without property', () => {
    expect(() => convert({ op: 'eq', args: [{}, 'opened'] })).toThrow('Invalid comparison operator specification')
  })
})
