---
title: service-kross
description: Kalisio geometrical intersection service over multiple data providers
---

# service-kross

_Kalisio geometrical intersection service over multiple data providers_

## Overview

**kross** finds the features of an **output dataset** intersecting an **overlay**, which is either a
GeoJSON geometry or the features of a dataset selected by a [CQL2-JSON](https://docs.ogc.org/is/21-065r2/21-065r2.html)
filter. Datasets are served by **providers** declared in the configuration:

| Provider | Datasets | Backend |
|---|---|---|
| `DuckDB` | one per entry of `datasets` | [DuckDB](https://duckdb.org) with the `spatial` and `httpfs` extensions, reading GeoParquet from object storage, HTTP or local files |
| `Kazarr` | retrieved from Kazarr, or listed in `datasets` | [Kazarr](https://github.com/kalisio/kazarr), only as output dataset: returns the grid points inside the polygons of the overlay |

See the [API](./service-kross-openapi.md) for the full reference, and [spatial SQL](./spatial-sql.md) for an introduction to the DuckDB spatial functions.

## Configuration

```js
providers: {
  DuckDB: {
    // DuckDB instance settings
    settings: { threads: '4', memory_limit: '1GB' },
    // Object storage access, mapped to a DuckDB S3 secret
    s3: {
      endpoint: process.env.S3_ENDPOINT, // host[:port], no scheme
      region: process.env.S3_REGION,
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      urlStyle: 'path'
    },
    datasets: {
      communes: {
        url: `s3://${process.env.S3_BUCKET}/admin-express/communes.parquet`,
        format: 'parquet',      // default from the extension, 'gdal' uses ST_Read
        geometry: 'geom',       // geometry column
        properties: ['insee_com', 'nom'] // properties returned by default, can be empty
      }
    }
  },
  Kazarr: {
    url: process.env.KAZARR_URL,
    token: process.env.KAZARR_TOKEN, // given as 'jwt' query parameter, if any
    isDefault: true,                 // used when the output dataset is not found in any provider
    refreshInterval: 10 * 60 * 1000, // optional, interval (ms) to refresh the datasets
    extract: {}                      // default extraction parameters
  }
}
```

Datasets are expected to be in the same CRS as the overlay (WGS84 longitude/latitude).

::: warning
Intersections currently require the geometry column of DuckDB datasets to be named `geom`, along with a `geom_bbox`
column holding the bounding box of each feature (`xmin`, `ymin`, `xmax`, `ymax`).
:::

## API

### `GET /api/capabilities/intersect`

Lists the available datasets, with the JSON schema of their properties for DuckDB ones:
`{ "sources": [{ "name": "communes", "schema": { ... } }, ...] }`.

### `POST /api/intersect`

| Body field | Type | Description |
|---|---|---|
| `output.dataset` | string | **required** - dataset whose features are returned |
| `output.project` | array | properties to return among the ones of the dataset, or `*` for all of them, instead of the ones configured by default |
| `output.query` | CQL2-JSON | additional filter on the returned features |
| `output.geometry` | string | how to return the geometry of the features, see [below](#output-geometry), default `full` |
| `output.tolerance` | number | simplification tolerance in degrees when `output.geometry` is `simplify`, default `0.0001` (about 10 meters) |
| `overlay.type` | string | **required** - `geometry` or `cql2-json` |
| `overlay.value` | object | **required** - GeoJSON geometry, or `{ dataset, query }` selecting the features of a dataset with a CQL2-JSON filter |
| `limit` | integer | maximum number of features, default `paginate.default.intersect` (1000), capped by `paginate.max.intersect` (10000) |

With a Kazarr output dataset the other `output` fields are the Kazarr extraction parameters, eg `variable` or `time`.
`output.geometry` and `output.tolerance` are ignored.

Responds with a GeoJSON `FeatureCollection`, each feature carrying `kross: { source }`.

When a CQL2-JSON overlay selects multiple features, an output feature is returned once per overlay feature it
intersects: the collection can hold duplicates, which count towards the `limit`. With `output.geometry` set to `clip`
each of them is clipped by the corresponding overlay feature.

```bash
curl -X POST http://localhost:8081/api/intersect \
  -H 'Content-Type: application/json' \
  -d '{
    "output": { "dataset": "communes", "project": ["insee_com", "nom"], "geometry": "none" },
    "overlay": { "type": "geometry", "value": { "type": "Polygon", "coordinates": [[[1.3,43.5],[1.5,43.5],[1.5,43.7],[1.3,43.7],[1.3,43.5]]] } }
  }'
```

::: warning
A limit or tolerance that is not positive, an unknown output geometry or an unknown property in
`output.project` is rejected with a `400` error. Other invalid inputs, eg an unknown dataset or filter property, are only logged and give an empty collection.
:::

#### Output geometry

Detailed geometries such as administrative boundaries can be very large, `output.geometry` tells what to return:

| Value | Geometry of the features | Use it to |
|---|---|---|
| `full` | as stored in the dataset (default) | get the exact geometry |
| `simplify` | with fewer vertices, according to `output.tolerance` | display features on a map |
| `clip` | only the part inside the overlay | compute areas or lengths inside the overlay |
| `none` | `null` | list features, when only their properties are needed |

- `simplify` processes each feature independently: small gaps or overlaps can appear between neighbours.
- `clip` returns lines or points for features only touching the overlay.
