import { describe, expect, it } from 'vitest';
import { customerScreenSnapshot, isCustomerScreenMode, customerScreenChannel } from './customer-screen';

const items = [{ name: 'Rice', quantity: '2 bags', price: 2400, cost: 100, stock: 12, staff: 'Private' }];
describe('customer screen privacy and sale state', () => {
  it('allows only the three modes', () => {
    expect(['TOTAL_ONLY', 'TOTAL_AND_CHANGE', 'FULL_LIST'].every(isCustomerScreenMode)).toBe(true);
    expect(isCustomerScreenMode('all')).toBe(false);
  });
  it('transmits only the permitted data', () => {
    const input = { phase: 'thanks' as const, total: 2000, items, paid: 2000, change: 500 };
    expect(customerScreenSnapshot('TOTAL_ONLY', input)).toEqual({ phase: 'thanks', total: 2000 });
    expect(customerScreenSnapshot('TOTAL_AND_CHANGE', input)).toEqual({ phase: 'thanks', total: 2000, paid: 2000, change: 500 });
    expect(customerScreenSnapshot('FULL_LIST', input)).toEqual({ phase: 'thanks', total: 2000, paid: 2000, change: 500, items: [{ name: 'Rice', quantity: '2 bags', price: 2400 }] });
  });
  it('reflects supplied totals after add, removal, discount and void without recalculating', () => {
    expect(customerScreenSnapshot('FULL_LIST', { phase: 'sale', total: 2400, items, paid: 999, change: 999 })).toEqual({ phase: 'sale', total: 2400, items: [{ name: 'Rice', quantity: '2 bags', price: 2400 }] });
    expect(customerScreenSnapshot('FULL_LIST', { phase: 'sale', total: 1900, items }).total).toBe(1900);
    expect(customerScreenSnapshot('FULL_LIST', { phase: 'sale', total: 1000, items: [] }).items).toEqual([]);
    expect(customerScreenSnapshot('FULL_LIST', { phase: 'idle', total: 0, items })).toEqual({ phase: 'idle' });
  });
  it('uses separate channels for tills and popup instances', () => {
    expect(customerScreenChannel('business:till1', 'a')).not.toBe(customerScreenChannel('business:till2', 'a'));
    expect(customerScreenChannel('business:till1', 'a')).not.toBe(customerScreenChannel('business:till1', 'b'));
  });
});
