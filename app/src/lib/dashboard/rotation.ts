/**
 * Reloj de la rotacion del dashboard.
 *
 * Todo se calcula a partir de una marca de tiempo, sin temporizadores: asi los
 * carriles no derivan, las ventanas del escritorio coinciden y el pin manual
 * solo tiene que guardar desde cuando se fijo un servidor.
 */

/** Subestados que recorre cada servidor en un carril. */
export type Substate = 'summary' | 'cpu' | 'ram' | 'data';

export const SUBSTATES: readonly Substate[] = ['summary', 'cpu', 'ram', 'data'];

/** Duracion de cada subestado. */
export const SUBSTATE_MS = 8_000;

/** Duracion completa de un servidor en un carril (los cuatro subestados). */
export const STEP_MS = SUBSTATE_MS * SUBSTATES.length;

/** Cada cuanto aparece la vista general. */
export const OVERVIEW_EVERY_MS = 120_000;

/** Cuanto dura la vista general. */
export const OVERVIEW_MS = 15_000;

function wrap(value: number, span: number): number {
	return ((value % span) + span) % span;
}

/** Desfase de cada carril para que los dos no cambien a la vez. */
export function lanePhase(lane: number): number {
	return (lane % 2) * (STEP_MS / 2);
}

/** Numero de step (servidor) de un carril en un instante dado. */
export function stepAt(nowMs: number, lane: number): number {
	return Math.floor((nowMs + lanePhase(lane)) / STEP_MS);
}

/** Subestado segun el tiempo transcurrido dentro de un ciclo. */
export function substateFromElapsed(elapsedMs: number): Substate {
	const progress = wrap(elapsedMs, STEP_MS);
	const index = Math.min(SUBSTATES.length - 1, Math.floor(progress / SUBSTATE_MS));
	return SUBSTATES[index]!;
}

/** Subestado que le toca a un carril en un instante dado. */
export function substateAt(nowMs: number, lane: number): Substate {
	return substateFromElapsed(nowMs + lanePhase(lane));
}

/** ¿Toca mostrar la vista general? */
export function overviewAt(nowMs: number): boolean {
	return wrap(nowMs, OVERVIEW_EVERY_MS) < OVERVIEW_MS;
}
