import { cql2sql } from '../src/utils.cql.js'
import { filterSource, filterSources, quoteIdentifier, quoteLiteral } from '../src/utils.js'
import { describe, it, expect } from 'vitest'

describe('core-service:utils:cql2sql', () => {
  describe('literal values', () => {
    it('should handle null values', () => {
      const result = cql2sql(null)
      expect(result.params).toEqual([null])
      expect(result.sql).toBe('?')
    })

    it('should handle string literals', () => {
      const result = cql2sql('hello')
      expect(result.params).toEqual(['hello'])
      expect(result.sql).toBe('?')
    })

    it('should handle number literals', () => {
      const result = cql2sql(42)
      expect(result.params).toEqual([42])
      expect(result.sql).toBe('?')
    })

    it('should handle boolean literals', () => {
      const result = cql2sql(true)
      expect(result.params).toEqual([true])
      expect(result.sql).toBe('?')
    })
  })

  describe('property references', () => {
    it('should quote simple property names', () => {
      const result = cql2sql({ property: 'name' })
      expect(result.sql).toBe('"name"')
    })

    it('should quote dotted property names', () => {
      const result = cql2sql({ property: 'address.city' })
      expect(result.sql).toBe('"address"."city"')
    })

    it('should throw on invalid property names', () => {
      expect(() => cql2sql({ property: '123invalid' })).toThrow('Invalid property name')
      expect(() => cql2sql({ property: 'name with spaces' })).toThrow('Invalid property name')
      expect(() => cql2sql({ property: 'name-with-dash' })).toThrow('Invalid property name')
    })

    it('should use custom mapProp function', () => {
      const result = cql2sql({ property: 'name' }, { mapProp: (p) => p })
      expect(result.sql).toBe('name')
    })

    it('should use custom placeholder function', () => {
      const result = cql2sql(null, { placeholder: (i) => `$${i}` })
      expect(result.params).toEqual([null])
      expect(result.sql).toBe('$1')
    })
  })

  describe('timestamp and date', () => {
    it('should handle timestamp values', () => {
      const ts = new Date('2024-01-01T00:00:00.000Z')
      const result = cql2sql({ timestamp: ts })
      expect(result.params).toEqual([ts])
      expect(result.sql).toBe('?')
    })

    it('should handle date values', () => {
      const result = cql2sql({ date: '2024-01-01' })
      expect(result.params).toEqual(['2024-01-01'])
      expect(result.sql).toBe('?')
    })
  })

  describe('bbox geometry', () => {
    it('should handle bbox objects', () => {
      const bbox = [-180, -90, 180, 90]
      const result = cql2sql({ bbox })
      expect(result.params).toEqual([JSON.stringify(bbox)])
      expect(result.sql).toBe('?')
    })
  })

  describe('geometry objects', () => {
    it('should handle point geometry', () => {
      const point = { type: 'Point', coordinates: [0, 0] }
      const result = cql2sql(point)
      expect(result.sql).toContain('ST_GeomFromGeoJSON')
      expect(result.params.length).toBe(1)
    })

    it('should handle LineString geometry', () => {
      const line = { type: 'LineString', coordinates: [[0, 0], [1, 1]] }
      const result = cql2sql(line)
      expect(result.sql).toContain('ST_GeomFromGeoJSON')
    })

    it('should handle Polygon geometry', () => {
      const polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }
      const result = cql2sql(polygon)
      expect(result.sql).toContain('ST_GeomFromGeoJSON')
    })

    it('should handle GeometryCollection', () => {
      const gc = { type: 'GeometryCollection', geometries: [] }
      const result = cql2sql(gc)
      expect(result.sql).toContain('ST_GeomFromGeoJSON')
    })
  })

  describe('logical operators', () => {
    it('should handle AND operator', () => {
      const result = cql2sql({
        op: 'AND',
        args: [
          { property: 'a' },
          { property: 'b' }
        ]
      })
      expect(result.sql).toBe('("a" AND "b")')
    })

    it('should handle OR operator', () => {
      const result = cql2sql({
        op: 'OR',
        args: [
          { property: 'a' },
          { property: 'b' }
        ]
      })
      expect(result.sql).toBe('("a" OR "b")')
    })

    it('should handle NOT operator', () => {
      const result = cql2sql({
        op: 'NOT',
        args: [{ property: 'a' }]
      })
      expect(result.sql).toBe('(NOT "a")')
    })

    it('should handle nested logical operators', () => {
      const result = cql2sql({
        op: 'AND',
        args: [
          { property: 'a' },
          {
            op: 'OR',
            args: [
              { property: 'b' },
              { property: 'c' }
            ]
          }
        ]
      })
      expect(result.sql).toContain('AND')
      expect(result.sql).toContain('OR')
    })
  })

  describe('comparison operators', () => {
    it('should handle equality (=)', () => {
      const result = cql2sql({ op: '=', args: [{ property: 'name' }, 'John'] })
      expect(result.sql).toBe('("name" = ?)')
    })

    it('should handle not equal (<>)', () => {
      const result = cql2sql({ op: '<>', args: [{ property: 'name' }, 'John'] })
      expect(result.sql).toBe('("name" <> ?)')
    })

    it('should handle less than (<)', () => {
      const result = cql2sql({ op: '<', args: [{ property: 'age' }, 18] })
      expect(result.sql).toBe('("age" < ?)')
    })

    it('should handle less than or equal (<=)', () => {
      const result = cql2sql({ op: '<=', args: [{ property: 'age' }, 18] })
      expect(result.sql).toBe('("age" <= ?)')
    })

    it('should handle greater than (>)', () => {
      const result = cql2sql({ op: '>', args: [{ property: 'age' }, 18] })
      expect(result.sql).toBe('("age" > ?)')
    })

    it('should handle greater than or equal (>=)', () => {
      const result = cql2sql({ op: '>=', args: [{ property: 'age' }, 18] })
      expect(result.sql).toBe('("age" >= ?)')
    })

    it('should handle case-insensitive operators', () => {
      const result = cql2sql({ op: '=', args: [{ property: 'name' }, 'John'] })
      expect(result.sql).toBe('("name" = ?)')
    })
  })

  describe('arithmetic operators', () => {
    it('should handle addition (+)', () => {
      const result = cql2sql({ op: '+', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" + "b")')
    })

    it('should handle subtraction (-)', () => {
      const result = cql2sql({ op: '-', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" - "b")')
    })

    it('should handle multiplication (*)', () => {
      const result = cql2sql({ op: '*', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" * "b")')
    })

    it('should handle division (/)', () => {
      const result = cql2sql({ op: '/', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" / "b")')
    })

    it('should handle modulo (%)', () => {
      const result = cql2sql({ op: '%', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" % "b")')
    })

    it('should handle integer division (div)', () => {
      const result = cql2sql({ op: 'div', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" / "b")')
    })

    it('should handle power (^)', () => {
      const result = cql2sql({ op: '^', args: [{ property: 'base' }, { property: 'exp' }] })
      expect(result.sql).toBe('POWER("base", "exp")')
    })
  })

  describe('special operators', () => {
    it('should handle IS NULL operator', () => {
      const result = cql2sql({ op: 'ISNULL', args: [{ property: 'name' }] })
      expect(result.sql).toBe('("name" IS NULL)')
    })

    it('should handle LIKE operator', () => {
      const result = cql2sql({ op: 'LIKE', args: [{ property: 'name' }, '%John%'] })
      expect(result.sql).toBe('("name" LIKE ?)')
    })

    it('should handle BETWEEN operator', () => {
      const result = cql2sql({
        op: 'BETWEEN',
        args: [
          { property: 'age' },
          { property: 'min_age' },
          { property: 'max_age' }
        ]
      })
      expect(result.sql).toBe('("age" BETWEEN "min_age" AND "max_age")')
    })

    it('should handle IN operator', () => {
      const result = cql2sql({
        op: 'IN',
        args: [
          { property: 'status' },
          ['active', 'pending', 'closed']
        ]
      })
      expect(result.sql).toBe('("status" IN (?, ?, ?))')
      expect(result.params).toEqual(['active', 'pending', 'closed'])
    })

    it('should throw on IN with empty list', () => {
      expect(() => cql2sql({
        op: 'IN',
        args: [{ property: 'status' }, []]
      })).toThrow('IN needs non-empty list')
    })

    it('should handle LOWER operator (casei)', () => {
      const result = cql2sql({ op: 'casei', args: [{ property: 'name' }] })
      expect(result.sql).toBe('LOWER("name")')
    })

    it('should handle UNACCENT operator (accenti)', () => {
      const result = cql2sql({ op: 'accenti', args: [{ property: 'name' }] })
      expect(result.sql).toBe('UNACCENT("name")')
    })
  })

  describe('array operators', () => {
    it('should handle array contains (@>)', () => {
      const result = cql2sql({ op: 'a_contains', args: [{ property: 'tags' }, 'important'] })
      expect(result.sql).toBe('("tags" @> ?)')
    })

    it('should handle array contained by (<@)', () => {
      const result = cql2sql({ op: 'a_containedby', args: [{ property: 'tags' }, { property: 'other_tags' }] })
      expect(result.sql).toBe('("tags" <@ "other_tags")')
    })

    it('should handle array overlaps (&&)', () => {
      const result = cql2sql({ op: 'a_overlaps', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" && "b")')
    })

    it('should handle array equals (=)', () => {
      const result = cql2sql({ op: 'a_equals', args: [{ property: 'a' }, { property: 'b' }] })
      expect(result.sql).toBe('("a" = "b")')
    })
  })

  describe('spatial operators', () => {
    it('should handle intersects', () => {
      const result = cql2sql({ op: 's_intersects', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Intersects("geom", "other")')
    })

    it('should handle equals (spatial)', () => {
      const result = cql2sql({ op: 's_equals', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Equals("geom", "other")')
    })

    it('should handle disjoint', () => {
      const result = cql2sql({ op: 's_disjoint', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Disjoint("geom", "other")')
    })

    it('should handle touches', () => {
      const result = cql2sql({ op: 's_touches', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Touches("geom", "other")')
    })

    it('should handle within', () => {
      const result = cql2sql({ op: 's_within', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Within("geom", "other")')
    })

    it('should handle overlaps (spatial)', () => {
      const result = cql2sql({ op: 's_overlaps', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Overlaps("geom", "other")')
    })

    it('should handle crosses', () => {
      const result = cql2sql({ op: 's_crosses', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Crosses("geom", "other")')
    })

    it('should handle contains', () => {
      const result = cql2sql({ op: 's_contains', args: [{ property: 'geom' }, { property: 'other' }] })
      expect(result.sql).toBe('ST_Contains("geom", "other")')
    })
  })

  describe('error handling', () => {
    it('should throw on unsupported operator', () => {
      expect(() => cql2sql({ op: 'UNKNOWN', args: [] })).toThrow('Unsupported operator')
    })

    it('should throw on unexpected array', () => {
      expect(() => cql2sql([1, 2, 3])).toThrow('Unexpected array')
    })

    it('should throw on unsupported node type', () => {
      expect(() => cql2sql({ unknown: 'value' })).toThrow('Unsupported node')
    })
  })

  describe('return value', () => {
    it('should return sql and params in result object', () => {
      const result = cql2sql({ property: 'name' })
      expect(result).toHaveProperty('sql')
      expect(result).toHaveProperty('params')
      expect(Array.isArray(result.params)).toBe(true)
    })

    it('should accumulate params across complex query', () => {
      const result = cql2sql({
        op: 'AND',
        args: [
          { op: '=', args: [{ property: 'name' }, 'John'] },
          { op: '>', args: [{ property: 'age' }, 18] }
        ]
      })
      expect(result.params.length).toBe(2)
      expect(result.params).toEqual(['John', 18])
    })
  })
})

describe('core-service:utils', () => {
  it('filters sources', () => {
    const sources = [{ name: 'communes' }, { name: 'departements' }, { name: 'zones/inondables' }]
    expect(filterSources(sources)).toHaveLength(3)
    expect(filterSources(sources, '*')).toHaveLength(3)
    expect(filterSources(sources, 'comm*')).toEqual([{ name: 'communes' }])
    expect(filterSources(sources, '{communes,departements}')).toHaveLength(2)
    expect(filterSources(sources, 'zones/*')).toEqual([{ name: 'zones/inondables' }])
    expect(filterSources(sources, 'unknown')).toEqual([])
  })

  it('filters a source name', () => {
    expect(filterSource('duckdb:communes')).toBe(true)
    expect(filterSource('duckdb:communes', 'duckdb:*')).toBe(true)
    expect(filterSource('duckdb:communes', 'other:*')).toBe(false)
  })

  it('quotes SQL', () => {
    expect(quoteIdentifier('na"me')).toBe('"na""me"')
    expect(quoteIdentifier(42)).toBe('"42"')
    expect(quoteLiteral("s3://b/l'x.parquet")).toBe("'s3://b/l''x.parquet'")
  })
})
