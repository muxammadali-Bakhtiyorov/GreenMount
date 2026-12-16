import type { IncomingMessage, ServerResponse } from 'node:http';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      ok: true,
      pipeline: 'greenmount-2025-2030',
      model: 'phase5_2025_v3_biome_stratified',
      modelFeatures: 15,
      regions: [
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'nuratau',
        'tugai_amudarya',
      ],
      trainingStrata: [
        'aralkum_saxaul',
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'kyzylkum_saxaul',
        'nuratau',
        'tugai_amudarya',
        'tugai_syrdarya',
        'tugai_zarafshan',
        'zaamin',
      ],
    })
  );
}
