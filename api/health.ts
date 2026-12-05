import type { IncomingMessage, ServerResponse } from 'node:http';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      ok: true,
      pipeline: 'greenmount-2025-2030',
      model: 'logit_spline_2025_2030',
      regions: [
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'nuratau',
        'tugai_amudarya',
      ],
    })
  );
}
