const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/**
 * Lanzador CommonJS para Plesk/Passenger.
 *
 * Passenger no carga correctamente `dist/index.js` como entrada ESM. Este
 * archivo se ejecuta como CommonJS y hace un `import()` dinamico del servidor,
 * que si se carga como ESM gracias a `"type": "module"` del package.json.
 */
const logFile = path.join(__dirname, 'launcher.log');

function log(message) {
	try {
		fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
	} catch {
		// Si no se puede escribir el log, no impedimos el arranque.
	}
}

log(`launcher start node=${process.version} cwd=${process.cwd()}`);
log(`DB_USER=${process.env.DB_USER ? '<set>' : '<missing>'} PORT=${process.env.PORT ?? '<missing>'}`);

import(pathToFileURL(path.join(__dirname, 'dist', 'index.js')).href)
	.then(() => log('index.js importado correctamente'))
	.catch((error) => {
		log(`ERROR al importar index.js:\n${error?.stack || error}`);
		process.exit(1);
	});
