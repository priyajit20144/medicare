import React from 'react';
import {
  Package,
  ShieldPlus,
  HeartPulse,
  Pill,
  Activity,
  Wind,
  Sparkles,
  Zap,
  Droplet,
  Droplets,
  Leaf,
  FlaskConical,
  Baby,
  Stethoscope,
  Dumbbell,
  Heart,
  Cross,
} from 'lucide-react';
import { Category } from '../../types';

export interface CategoryCircleDisplay {
  id: string;
  name: string;
  slug: string;
  iconName: string;
  bgColor: string;
  iconColor: string;
  haloColor: string;
  itemCount?: number;
}

const CATEGORY_STYLE_MAP: Record<string, {
  bgColor: string;
  iconColor: string;
  haloColor: string;
  iconName: string;
}> = {
  all: {
    bgColor: 'bg-emerald-50 hover:bg-emerald-100',
    iconColor: 'text-emerald-700',
    haloColor: 'group-hover:ring-emerald-400',
    iconName: 'Package',
  },
  antibiotics: {
    bgColor: 'bg-teal-50 hover:bg-teal-100',
    iconColor: 'text-teal-600',
    haloColor: 'group-hover:ring-teal-400',
    iconName: 'ShieldPlus',
  },
  cardiovascular: {
    bgColor: 'bg-rose-50 hover:bg-rose-100',
    iconColor: 'text-rose-600',
    haloColor: 'group-hover:ring-rose-400',
    iconName: 'HeartPulse',
  },
  'pain-relief': {
    bgColor: 'bg-amber-50 hover:bg-amber-100',
    iconColor: 'text-amber-600',
    haloColor: 'group-hover:ring-amber-400',
    iconName: 'Pill',
  },
  'diabetes-care': {
    bgColor: 'bg-blue-50 hover:bg-blue-100',
    iconColor: 'text-blue-600',
    haloColor: 'group-hover:ring-blue-400',
    iconName: 'Activity',
  },
  'respiratory-allergy': {
    bgColor: 'bg-sky-50 hover:bg-sky-100',
    iconColor: 'text-sky-600',
    haloColor: 'group-hover:ring-sky-400',
    iconName: 'Wind',
  },
  'digestive-health': {
    bgColor: 'bg-purple-50 hover:bg-purple-100',
    iconColor: 'text-purple-600',
    haloColor: 'group-hover:ring-purple-400',
    iconName: 'Sparkles',
  },
  'vitamins-supplements': {
    bgColor: 'bg-emerald-50 hover:bg-emerald-100',
    iconColor: 'text-emerald-600',
    haloColor: 'group-hover:ring-emerald-400',
    iconName: 'Zap',
  },
  'skin-care': {
    bgColor: 'bg-pink-50 hover:bg-pink-100',
    iconColor: 'text-pink-600',
    haloColor: 'group-hover:ring-pink-400',
    iconName: 'Droplet',
  },
  'herbal-care': {
    bgColor: 'bg-lime-50 hover:bg-lime-100',
    iconColor: 'text-lime-700',
    haloColor: 'group-hover:ring-lime-400',
    iconName: 'Leaf',
  },
  medicine: {
    bgColor: 'bg-cyan-50 hover:bg-cyan-100',
    iconColor: 'text-cyan-600',
    haloColor: 'group-hover:ring-cyan-400',
    iconName: 'Pill',
  },
  'lab-tests': {
    bgColor: 'bg-indigo-50 hover:bg-indigo-100',
    iconColor: 'text-indigo-600',
    haloColor: 'group-hover:ring-indigo-400',
    iconName: 'FlaskConical',
  },
};

const DYNAMIC_FALLBACK_STYLES = [
  { bgColor: 'bg-teal-50 hover:bg-teal-100', iconColor: 'text-teal-700', haloColor: 'group-hover:ring-teal-400', iconName: 'Pill' },
  { bgColor: 'bg-indigo-50 hover:bg-indigo-100', iconColor: 'text-indigo-700', haloColor: 'group-hover:ring-indigo-400', iconName: 'Activity' },
  { bgColor: 'bg-amber-50 hover:bg-amber-100', iconColor: 'text-amber-700', haloColor: 'group-hover:ring-amber-400', iconName: 'Sparkles' },
  { bgColor: 'bg-rose-50 hover:bg-rose-100', iconColor: 'text-rose-700', haloColor: 'group-hover:ring-rose-400', iconName: 'HeartPulse' },
  { bgColor: 'bg-cyan-50 hover:bg-cyan-100', iconColor: 'text-cyan-700', haloColor: 'group-hover:ring-cyan-400', iconName: 'ShieldPlus' },
];

export const CategoryIcon: React.FC<{ iconName: string; className?: string }> = ({
  iconName,
  className = 'w-6 h-6',
}) => {
  switch (iconName) {
    case 'ShieldPlus':
      return <ShieldPlus className={className} />;
    case 'HeartPulse':
      return <HeartPulse className={className} />;
    case 'Pill':
      return <Pill className={className} />;
    case 'Activity':
      return <Activity className={className} />;
    case 'Wind':
      return <Wind className={className} />;
    case 'Sparkles':
      return <Sparkles className={className} />;
    case 'Zap':
      return <Zap className={className} />;
    case 'Droplet':
      return <Droplet className={className} />;
    case 'Droplets':
      return <Droplets className={className} />;
    case 'Package':
      return <Package className={className} />;
    case 'Leaf':
      return <Leaf className={className} />;
    case 'FlaskConical':
      return <FlaskConical className={className} />;
    case 'Baby':
      return <Baby className={className} />;
    case 'Stethoscope':
      return <Stethoscope className={className} />;
    case 'Dumbbell':
      return <Dumbbell className={className} />;
    case 'Heart':
      return <Heart className={className} />;
    default:
      return <Pill className={className} />;
  }
};

export function buildCategoryDisplayList(
  apiCategories: Category[] = [],
  totalAllCount: number = 0
): CategoryCircleDisplay[] {
  const allCategoryItem: CategoryCircleDisplay = {
    id: 'cat-all',
    name: 'All Products',
    slug: 'all',
    iconName: 'Package',
    bgColor: 'bg-emerald-50 hover:bg-emerald-100',
    iconColor: 'text-emerald-700',
    haloColor: 'group-hover:ring-emerald-400',
    itemCount: totalAllCount > 0 ? totalAllCount : undefined,
  };

  if (!apiCategories || apiCategories.length === 0) {
    return [allCategoryItem];
  }

  const mappedList: CategoryCircleDisplay[] = apiCategories.map((cat, idx) => {
    const slugKey = (cat.slug || '').toLowerCase();
    const stylePreset = CATEGORY_STYLE_MAP[slugKey] || DYNAMIC_FALLBACK_STYLES[idx % DYNAMIC_FALLBACK_STYLES.length];

    return {
      id: cat._id,
      name: cat.name,
      slug: cat.slug,
      iconName: cat.iconName || stylePreset.iconName,
      bgColor: stylePreset.bgColor,
      iconColor: stylePreset.iconColor,
      haloColor: stylePreset.haloColor,
      itemCount: cat.itemCount,
    };
  });

  return [allCategoryItem, ...mappedList];
}

