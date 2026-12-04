import type { FastifyInstance } from 'fastify';
import type { AlertCreateResult, AlertDeactivatedEvent, AlertEvent } from 'server-monitor-shared';
import type { EventHub } from '../events.js';
import { generateAlertToken, hashToken } from '../store.js';
import type { Store } from '../store.js';
import { parseLog } from './logInput.js';

interface Deps {
	store: Store;
	events: EventHub;
}

/** Extrae el bearer de una peticion autenticada con token de alerta. */
function alertToken(headers: { authorization?: string }): string | null {
	const match = /^Bearer\s+(.+)$/i.exec(headers.authorization?.trim() ?? '');
	return match?.[1]?.trim() || null;
}

export function registerAlertRoutes(app: FastifyInstance, deps: Deps): void {
	const { store, events } = deps;

	/**
	 * Alta de una alerta: mismo cuerpo que un log. Devuelve el token de
	 * desactivacion, que no se vuelve a entregar.
	 */
	app.post<{ Body: unknown }>('/api/alerts', async (request, reply) => {
		const input = parseLog(request.body);
		if (!input) return reply.code(400).send({ error: 'Alerta invalida' });

		const token = generateAlertToken();
		const alert = await store.insertAlert(input, hashToken(token));

		const event: AlertEvent = { ...alert, event: 'alert' };
		events.publish(event);

		const result: AlertCreateResult = { alert, token };
		return reply.code(201).send(result);
	});

	/** Latido de una alerta activa. Autenticado con su propio token. */
	app.post('/api/alerts/heartbeat', async (request, reply) => {
		const token = alertToken(request.headers);
		if (!token) return reply.code(401).send({ error: 'Token de alerta requerido' });

		const tokenHash = hashToken(token);
		const alert = await store.findAlertByToken(tokenHash);
		if (!alert) return reply.code(401).send({ error: 'Token de alerta invalido' });
		if (alert.deactivatedAt !== null) {
			return reply.code(409).send({
				error: 'Alerta desactivada',
				alertId: alert.id,
				deactivatedAt: alert.deactivatedAt
			});
		}

		const now = Date.now();
		if (!(await store.touchAlert(tokenHash, now))) {
			return reply.code(409).send({ error: 'Alerta desactivada', alertId: alert.id });
		}

		return { ok: true, alertId: alert.id, lastHeartbeatAt: now };
	});

	/** Desactivacion explicita. Idempotente si la alerta ya estaba cerrada. */
	app.post('/api/alerts/deactivate', async (request, reply) => {
		const token = alertToken(request.headers);
		if (!token) return reply.code(401).send({ error: 'Token de alerta requerido' });

		const result = await store.deactivateAlertByToken(hashToken(token), Date.now());
		if (!result) return reply.code(401).send({ error: 'Token de alerta invalido' });

		if (result.changed) {
			const event: AlertDeactivatedEvent = {
				event: 'alert-deactivated',
				alertId: result.alertId,
				deactivatedAt: result.deactivatedAt
			};
			events.publish(event);
		}

		return { ok: true, alertId: result.alertId, deactivatedAt: result.deactivatedAt };
	});
}
