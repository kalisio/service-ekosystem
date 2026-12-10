import { describe, it, expect } from 'vitest'
import { toGeometry } from '../src/utils.js'

// Note: SQL helpers (filterSources, quoteIdentifier, quoteLiteral) and the DuckDB
// provider now live in @kalisio/core-service and are tested there

describe('kross:utils', () => {
  it('extracts geometries', () => {
    const point = { type: 'Point', coordinates: [1, 2] }
    expect(toGeometry(point)).toEqual(point)
    expect(toGeometry({ type: 'Feature', geometry: point })).toEqual(point)
  })

  it('supports all geometry types', () => {
    const geometries = [
      { type: 'MultiPoint', coordinates: [[0, 0], [1, 1]] },
      { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
      { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]]] },
      { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] }
    ]
    geometries.forEach((geometry) => {
      expect(toGeometry(geometry)).toEqual(geometry)
    })
  })

  it('validates geometry collections', () => {
    const point = { type: 'Point', coordinates: [1, 2] }
    const collection = { type: 'GeometryCollection', geometries: [point] }
    expect(toGeometry(collection)).toEqual(collection)
    // Empty collections are valid
    expect(toGeometry({ type: 'GeometryCollection', geometries: [] })).toBeTruthy()
    // Nested valid collections are valid
    expect(toGeometry({ type: 'GeometryCollection', geometries: [collection, point] })).toBeTruthy()
    // Collections with an invalid geometry are rejected
    expect(toGeometry({ type: 'GeometryCollection', geometries: [point, { type: 'Point' }] })).toBeNull()
  })

  it('rejects invalid geometries', () => {
    expect(toGeometry({ type: 'FeatureCollection', features: [] })).toBeNull()
    expect(toGeometry({ type: 'Point' })).toBeNull() // No coordinates
    expect(toGeometry({ type: 'Unknown' })).toBeNull()
    expect(toGeometry({ type: 'Feature' })).toBeNull() // No geometry
    expect(toGeometry(null)).toBeNull()
    expect(toGeometry(undefined)).toBeNull()
    expect(toGeometry('Point')).toBeNull()
    expect(toGeometry([1, 2])).toBeNull()
  })
})
