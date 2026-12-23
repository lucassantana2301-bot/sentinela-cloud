import { describe, expect, it } from 'vitest';
import type { FindingFilter } from '../lib/filter';
import { filterFindings, isFiltering, NO_FILTER } from '../lib/filter';
import { resourceLabel } from '../lib/finding-text';
import { findingOf } from './fixture';

const ssh = findingOf('SEN-NET-002', 'libera-ssh');
const vm = findingOf('SEN-NET-003', 'maquina-site');
const backup = findingOf('SEN-SQL-003', 'banco-pedidos');
const unknown = { ...findingOf('SEN-VM-003', 'maquina-site'), id: 'x', ruleId: 'SEN-NOVA-999' };
const all = [ssh, vm, backup, unknown];

const found = (filter: Partial<FindingFilter>) => filterFindings(all, { ...NO_FILTER, ...filter });

describe('filtro de achados', () => {
  it('sem filtro devolve tudo', () => {
    expect(found({})).toEqual(all);
    expect(isFiltering({ ...NO_FILTER, query: '  ' })).toBe(false);
  });

  it('combina gravidade, categoria e nível', () => {
    expect(found({ severity: 'media' })).toEqual([vm, backup]);
    expect(found({ severity: 'media', category: 'rede' })).toEqual([vm]);
    expect(found({ category: 'rede', level: 'avancado' })).toEqual([]);
  });

  it('busca sem depender de acento, maiúscula ou ordem das palavras', () => {
    expect(found({ query: 'MAQUINA publico' })).toEqual([vm]);
    expect(found({ query: 'automatico pedidos' })).toEqual([backup]);
  });

  it('busca pelo nome da categoria, pela gravidade e pelo ID da regra', () => {
    expect(found({ query: 'dados' })).toContain(backup);
    expect(found({ query: 'alta ssh' })).toEqual([ssh]);
    expect(found({ query: 'sen-net-002' })).toEqual([ssh]);
  });

  it('encontra pelo recurso copiado da própria tela, com a região entre parênteses', () => {
    const regional = { ...backup, resource: { ...backup.resource, location: 'southamerica-east1' } };
    expect(filterFindings([ssh, regional], { ...NO_FILTER, query: resourceLabel(regional) })).toEqual([regional]);
  });

  it('regra desconhecida aparece na busca, mas não some dentro de uma categoria errada', () => {
    expect(found({ query: 'nova-999' })).toEqual([unknown]);
    expect(found({ category: 'maquinas' })).toEqual([]);
  });
});
