import { describe, expect, it } from 'vitest';
import {
  exportClusterToConfigXml,
  exportClusterToJson,
  importClusterFromConfigXml,
  importClusterFromJson,
} from './config-xml';
import {
  generateValidDeviceId,
  getShortDeviceId,
  validateDeviceId,
} from './device-id';
import { buildSmartMergedContent, computeSideBySideDiff } from './diff';
import { createSeedClusterState } from './seed';

describe('Syncthing Device ID Luhn-32 validator', () => {
  it('generates and validates deterministic and random Luhn-32 Device IDs', () => {
    const detA = generateValidDeviceId('cluster-node-alpha');
    const detB = generateValidDeviceId('cluster-node-alpha');
    expect(detA).toBe(detB);
    expect(detA.split('-')).toHaveLength(8);

    const checked = validateDeviceId(detA);
    expect(checked.valid).toBe(true);
    expect(checked.normalized).toBe(detA);
    expect(checked.shortId).toBe(getShortDeviceId(detA));

    const randomId = generateValidDeviceId();
    expect(validateDeviceId(randomId).valid).toBe(true);
  });

  it('applies Syncthing typo correction (0->O, 1->I, 8->B) and rejects bad check digits', () => {
    const id = generateValidDeviceId('typo-test-node');
    const typoed = id.replace(/O/g, '0').replace(/I/g, '1').replace(/B/g, '8').toLowerCase();
    const res = validateDeviceId(typoed);
    expect(res.valid).toBe(true);
    expect(res.normalized).toBe(id);

    // Flip the last check digit
    const lastChar = id[id.length - 1] === 'A' ? 'B' : 'A';
    const corrupted = `${id.slice(0, -1)}${lastChar}`;
    const invalid = validateDeviceId(corrupted);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toMatch(/check digit/i);
  });
});

describe('Conflict side-by-side diff & merge resolver', () => {
  it('computes paired context, modified, removed, and added lines cleanly', () => {
    const local = ['line 1', 'protocol = "quic"', 'line 3', 'local only'].join('\n');
    const remote = ['line 1', 'protocol = "tcp+quic"', 'line 3', 'remote added'].join('\n');

    const diff = computeSideBySideDiff(local, remote);
    expect(diff.unchangedLines).toBe(2);
    expect(diff.modifiedLines).toBe(2);
    expect(diff.rows[0]?.kind).toBe('context');
    expect(diff.rows[1]?.kind).toBe('modified');
    expect(diff.rows[1]?.leftText).toBe('protocol = "quic"');
    expect(diff.rows[1]?.rightText).toBe('protocol = "tcp+quic"');

    const merged = buildSmartMergedContent(local, remote, 'ThinkPad X1');
    expect(merged).toContain('protocol = "quic"');
    expect(merged).toContain('protocol = "tcp+quic"');
    expect(merged).toContain('ThinkPad X1');
  });
});

describe('Syncthing config.xml & JSON portability', () => {
  it('round-trips cluster devices, folders, versioning, and .stignore through config.xml', () => {
    const seed = createSeedClusterState();
    const xml = exportClusterToConfigXml(seed);

    expect(xml).toContain('<configuration version="52">');
    expect(xml).toContain('id="obsidian-notes"');
    expect(xml).toContain('<stignore>');
    expect(xml).toContain('name="ThinkPad X1"');

    const reimported = importClusterFromConfigXml(xml, seed);
    expect(reimported.version).toBe(52);
    expect(reimported.devices).toHaveLength(seed.devices.length);
    expect(reimported.folders).toHaveLength(seed.folders.length);
    expect(reimported.folders[0]?.id).toBe('obsidian-notes');
    expect(reimported.folders[0]?.stignore).toContain('!/.obsidian/community-plugins.json');
  });

  it('rejects malformed XML and invalid Device IDs during config.xml import', () => {
    const seed = createSeedClusterState();
    expect(() => importClusterFromConfigXml('<not-syncthing/>', seed)).toThrow(
      /<configuration>/i,
    );
    expect(() =>
      importClusterFromConfigXml(
        '<configuration version="52"><device id="BAD-ID" name="Broken"></device></configuration>',
        seed,
      ),
    ).toThrow(/Invalid <device/i);
  });

  it('round-trips JSON cluster snapshots and rejects invalid payloads', () => {
    const seed = createSeedClusterState();
    const json = exportClusterToJson(seed);
    const restored = importClusterFromJson(json);
    expect(restored.folders).toHaveLength(seed.folders.length);
    expect(restored.devices).toHaveLength(seed.devices.length);

    expect(() => importClusterFromJson('{bad json')).toThrow(/Malformed JSON/i);
    expect(() => importClusterFromJson('{"devices":[],"folders":[]}')).toThrow(
      /at least one/i,
    );
  });
});
