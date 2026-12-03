import { describe, it, expect } from 'vitest';
import { buildCategoryDisplayList } from '../components/medicines/categoryHelper';
import { Category } from '../types';

describe('Medicines Integration & Category Display Tests', () => {
  it('builds category display with All Products first when categories list is empty', () => {
    const list = buildCategoryDisplayList([], 0);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('cat-all');
    expect(list[0].name).toBe('All Products');
    expect(list[0].slug).toBe('all');
  });

  it('maps real database categories into circle display items with item counts', () => {
    const mockCategories: Category[] = [
      {
        _id: 'cat-1',
        name: 'Antibiotics & Anti-Infectives',
        slug: 'antibiotics',
        itemCount: 5,
        iconName: 'ShieldPlus',
      },
      {
        _id: 'cat-2',
        name: 'Cardiovascular & Blood Pressure',
        slug: 'cardiovascular',
        itemCount: 8,
        iconName: 'HeartPulse',
      },
      {
        _id: 'cat-3',
        name: 'Pain Relief & Analgesics',
        slug: 'pain-relief',
        itemCount: 12,
        iconName: 'Pill',
      },
    ];

    const list = buildCategoryDisplayList(mockCategories, 25);
    expect(list).toHaveLength(4); // All Products + 3 categories

    // First item is All Products
    expect(list[0].name).toBe('All Products');
    expect(list[0].itemCount).toBe(25);

    // Mapped categories
    expect(list[1].name).toBe('Antibiotics & Anti-Infectives');
    expect(list[1].slug).toBe('antibiotics');
    expect(list[1].itemCount).toBe(5);
    expect(list[1].iconName).toBe('ShieldPlus');

    expect(list[2].name).toBe('Cardiovascular & Blood Pressure');
    expect(list[2].slug).toBe('cardiovascular');
    expect(list[2].itemCount).toBe(8);

    expect(list[3].name).toBe('Pain Relief & Analgesics');
    expect(list[3].slug).toBe('pain-relief');
    expect(list[3].itemCount).toBe(12);
  });

  it('gracefully assigns fallback colors and icons to custom admin-created categories', () => {
    const mockCustomCategory: Category[] = [
      {
        _id: 'cat-custom-99',
        name: 'Neurology & Brain Health',
        slug: 'neurology-brain-health',
        itemCount: 3,
      },
    ];

    const list = buildCategoryDisplayList(mockCustomCategory, 3);
    expect(list).toHaveLength(2);
    expect(list[1].name).toBe('Neurology & Brain Health');
    expect(list[1].bgColor).toBeDefined();
    expect(list[1].iconColor).toBeDefined();
    expect(list[1].iconName).toBeDefined();
  });
});

