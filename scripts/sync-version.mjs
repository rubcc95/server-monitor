// Se ejecuta desde el script "version" de package.json (npm version X.Y.Z).
// La fuente unica de version es el package.json de la raiz; aqui se copia al
// resto de ficheros que no pueden leerla por si mismos.
import { readFileSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

function update(file, regex, replacement) {
	const before = readFileSync(file, 'utf8');
	const after = before.replace(regex, replacement);
	if (after === before && !before.includes(`"${version}"`)) {
		throw new Error(`No se pudo actualizar la version en ${file}`);
	}
	writeFileSync(file, after);
}

// Cargo.toml: solo la linea version de [package]
update('daemon/Cargo.toml', /^(\[package\][\s\S]*?^version\s*=\s*)"[^"]*"/m, `$1"${version}"`);

// Cargo.lock: la entrada del propio paquete (cargo build --locked falla si no coincide)
update(
	'daemon/Cargo.lock',
	/(name = "server-monitor-daemon"\r?\nversion = )"[^"]*"/,
	`$1"${version}"`
);

console.log(`Version sincronizada: ${version}`);
