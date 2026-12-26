import { describe, expect, it } from 'vitest';
import { isLocalAddress } from './local-address.js';

describe('isLocalAddress', () => {
  it('knows addresses on the own network', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.9.9',
      '192.168.4.20',
      '100.100.1.1',
      'nas',
      'nas.local',
      'NAS.lan',
      'box.home.arpa',
      'host.docker.internal',
      '[::1]',
      '[fd12:3456::1]',
      '[fe80::1]',
    ]) {
      expect(isLocalAddress(`http://${host}:8000/v1`), host).toBe(true);
    }
  });

  it('takes anything else for a service elsewhere', () => {
    for (const address of [
      'https://api.openai.com/v1',
      'https://openrouter.ai/api/v1',
      'http://172.32.0.1/v1',
      'http://192.169.1.1/v1',
      'http://100.128.0.1/v1',
      'http://8.8.8.8/v1',
      'http://192.168.1.1.example.com/v1',
      'http://10.example.com/v1',
      'http://nas.local@api.example.com/v1',
      'https://fd-models.example.com/v1',
      'http://[2606:4700::1]/v1',
      'http://[::ffff:8.8.8.8]/v1',
      '',
      'nas',
    ]) {
      expect(isLocalAddress(address), address).toBe(false);
    }
  });
});
