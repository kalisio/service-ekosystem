function duckdbTypeToJsonSchema (type) {
  const t = type.toUpperCase()

  // Types numériques entiers
  if (/^(TINYINT|SMALLINT|INTEGER|INT|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT)$/.test(t)) {
    return { type: 'integer' }
  }

  // Types numériques décimaux
  if (/^(FLOAT|REAL|DOUBLE|DECIMAL|NUMERIC)/.test(t)) {
    return { type: 'number' }
  }

  // Booléen
  if (t === 'BOOLEAN' || t === 'BOOL') {
    return { type: 'boolean' }
  }

  // Dates et heures
  if (t === 'DATE') {
    return { type: 'string', format: 'date' }
  }

  if (t.includes('TIMESTAMP')) {
    return { type: 'string', format: 'date-time' }
  }

  if (t === 'TIME' || t.startsWith('TIME ')) {
    return { type: 'string', format: 'time' }
  }

  // Géométrie GeoParquet
  if (t === 'GEOMETRY' || t === 'GEOGRAPHY') {
    return {
      type: 'object',
      description: 'Geometry (GeoParquet)',
      properties: {
        type: { type: 'string' },
        coordinates: { type: 'array' }
      }
    }
  }

  // Chaînes
  if (t === 'VARCHAR' || t === 'STRING' || t === 'TEXT' || t === 'UUID') {
    return { type: 'string' }
  }

  // Binaire
  if (t === 'BLOB' || t === 'BYTEA' || t === 'BIT') {
    return { type: 'string', contentEncoding: 'base64' }
  }

  // Types complexes
  if (t.endsWith('[]')) {
    return {
      type: 'array',
      items: {}
    }
  }

  // Type inconnu
  return {
    description: `DuckDB type: ${type}`
  }
}

export function toJsonSchema (schema) {
  const properties = {}

  for (const column of schema.columns) {
    properties[column.name] = duckdbTypeToJsonSchema(column.type)
  }

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: schema.url.split('/').pop(),
    type: 'object',
    properties
  }
}
