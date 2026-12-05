import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { AllocationRequest } from '../shared/types.ts';
import { allocate } from './allocations.ts';
import { addStock, getLabState, resetLab } from './lab.ts';
import { recordServerSale } from './sales.ts';

export interface AppDeps {
  pool: pg.Pool;
  labMode: boolean;
  logger?: boolean;
}

export function buildApp({ pool, labMode, logger = false }: AppDeps): FastifyInstance {
  const app = Fastify({ logger });

  app.get('/api/health', async () => ({ ok: true }));

  app.post<{ Params: { tillId: string }; Body: Partial<AllocationRequest> }>(
    '/api/tills/:tillId/allocations',
    async (req, reply) => {
      const result = await allocate(pool, req.params.tillId, req.body);
      return reply.code(result.status).send(result.body);
    },
  );

  app.post('/api/sales', async (req, reply) => {
    const result = await recordServerSale(pool, req.body);
    return reply.code(result.status).send(result.body);
  });

  if (labMode) {
    app.get('/api/lab/state', async () => getLabState(pool));
    app.post('/api/lab/reset', async (_req, reply) => {
      await resetLab(pool);
      return reply.code(204).send();
    });
    app.post<{ Body: { units?: unknown } }>('/api/lab/stock', async (req, reply) => {
      const units = req.body?.units;
      if (!Number.isSafeInteger(units) || (units as number) < 1)
        return reply.code(422).send({ error: 'invalid_sale', detail: 'units must be an integer >= 1' });
      await addStock(pool, units as number);
      return reply.code(204).send();
    });
  }

  return app;
}
