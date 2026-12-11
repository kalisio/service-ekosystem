import { describe, it, expect } from 'vitest'
import { toGeometry } from '../src/utils.js'

describe('kross:utils:toGeometry', () => {
  const point = { type: 'Point', coordinates: [1, 2] }

  it('accepts geometries', () => {
    const geometries = [
      point,
      { type: 'MultiPoint', coordinates: [[1, 2], [3, 4]] },
      { type: 'LineString', coordinates: [[1, 2], [3, 4]] },
      { type: 'MultiLineString', coordinates: [[[1, 2], [3, 4]]] },
      { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] }
    ]
    geometries.forEach(geometry => expect(toGeometry(geometry)).toBe(geometry))
  })

  it('extracts the geometry of a feature', () => {
    expect(toGeometry({ type: 'Feature', properties: {}, geometry: point })).toBe(point)
    expect(toGeometry({ type: 'Feature', properties: {}, geometry: null })).toBeNull()
  })

  it('accepts valid geometry collections', () => {
    const collection = { type: 'GeometryCollection', geometries: [point, { type: 'GeometryCollection', geometries: [point] }] }
    expect(toGeometry(collection)).toBe(collection)
    expect(toGeometry({ type: 'GeometryCollection', geometries: [] })).toBeTruthy()
  })

  it('rejects invalid geometry collections', () => {
    expect(toGeometry({ type: 'GeometryCollection' })).toBeNull()
    expect(toGeometry({ type: 'GeometryCollection', geometries: [point, { type: 'Point' }] })).toBeNull()
  })

  it('rejects invalid inputs', () => {
    expect(toGeometry(null)).toBeNull()
    expect(toGeometry(undefined)).toBeNull()
    expect(toGeometry('Point')).toBeNull()
    expect(toGeometry([1, 2])).toBeNull()
    expect(toGeometry({ type: 'Point' })).toBeNull()
    expect(toGeometry({ type: 'Point', coordinates: 'invalid' })).toBeNull()
    expect(toGeometry({ type: 'Circle', coordinates: [1, 2] })).toBeNull()
    expect(toGeometry({ type: 'FeatureCollection', features: [] })).toBeNull()
  })
})
