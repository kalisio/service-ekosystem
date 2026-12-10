// Map service endpoints used to template the layer and category definitions, overridable from the environment
const domain = (process.env.SUBDOMAIN ? process.env.SUBDOMAIN : 'test.kalisio.xyz')
const gatewayUrl = process.env.API_GATEWAY_URL

module.exports = {
  domain,
  gatewayUrl: (gatewayUrl || 'https://api.' + domain),
  wmtsUrl: (gatewayUrl ? gatewayUrl + '/wmts/1.0.0' : 'https://mapcache.' + domain + '/mapcache/wmts/1.0.0'),
  tmsUrl: (gatewayUrl ? gatewayUrl + '/tms/1.0.0' : 'https://mapcache.' + domain + '/mapcache/tms/1.0.0'),
  wmsUrl: (gatewayUrl ? gatewayUrl + '/wms' : 'https://mapcache.' + domain + '/mapcache'),
  wcsUrl: (gatewayUrl ? gatewayUrl + '/wcs' : 'https://mapserver.' + domain + '/cgi-bin/ows'),
  k2Url: process.env.K2_URL || (gatewayUrl ? gatewayUrl + '/k2' : 'https://k2.' + domain),
  s3Url: process.env.S3_URL || (gatewayUrl ? gatewayUrl + '/s3' : 'https://s3.eu-central-1.amazonaws.com')
}
