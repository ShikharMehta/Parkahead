// Site adapters turn each parking-system vendor's event format into one gate signal.
// 'mock' is used until a mall signs up; add one adapter per vendor on implementation.

export interface GateSignal {
  gateCode: string;
  direction: 'entry' | 'exit';
  plate: string;
}

export interface SiteAdapter {
  name: string;
  parse(body: unknown): GateSignal;
}

export class AdapterError extends Error {}

const mock: SiteAdapter = {
  name: 'mock',
  // {"gate_code":"G1-ENTRY","direction":"entry","plate":"UP16AB1234","captured_at":"..."}
  parse(body: unknown): GateSignal {
    const b = (body ?? {}) as Record<string, unknown>;
    if (typeof b.gate_code !== 'string' || !b.gate_code) throw new AdapterError('gate_code required');
    if (b.direction !== 'entry' && b.direction !== 'exit') throw new AdapterError('direction must be entry or exit');
    if (typeof b.plate !== 'string' || !b.plate) throw new AdapterError('plate required');
    return { gateCode: b.gate_code, direction: b.direction, plate: b.plate };
  },
};

const adapters: Record<string, SiteAdapter> = { mock };

export function getAdapter(name: string): SiteAdapter | undefined {
  return adapters[name];
}
