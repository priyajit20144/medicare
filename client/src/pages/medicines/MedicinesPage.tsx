import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  SlidersHorizontal,
  X,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  Check,
  Package,
  Leaf,
  Pill,
  FlaskConical,
  Activity,
  Droplets,
  Baby,
  Stethoscope,
  Dumbbell,
  ArrowUpRight,
  ArrowRight,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../api/client';
import { Medicine, Category } from '../../types';
import { useCartStore } from '../../store/cartStore';
import { LoadingState } from '../../components/common/LoadingState';
import {
  MedicineShowcaseItem,
  PromoBentoItem,
  TRENDING_PRODUCTS,
  BENTO_PROMOS,
  GRID_MEDICINES,
} from '../../components/medicines/medicineData';
import {
  CategoryIcon,
  buildCategoryDisplayList,
  CategoryCircleDisplay,
} from '../../components/medicines/categoryHelper';
import { MedicineCard } from '../../components/medicines/MedicineCard';
import { MedicineQuickViewModal } from '../../components/medicines/MedicineQuickViewModal';
import { formatINR } from '../../utils/currency';

interface ToastNotification {
  id: string;
  title: string;
  image?: string;
  price: number;
}

export const MedicinesPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { addToCart, setIsOpen } = useCartStore();

  const search = searchParams.get('search') || '';
  const categoryParam = searchParams.get('category') || '';
  const requiresPrescription = searchParams.get('requiresPrescription') || '';
  const sort = searchParams.get('sort') || 'newest';
  const page = parseInt(searchParams.get('page') || '1', 10);

  const [activeCategoryName, setActiveCategoryName] = useState<string>('All Products');
  const [quickViewProduct, setQuickViewProduct] = useState<MedicineShowcaseItem | PromoBentoItem | Medicine | null>(null);
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [bentoAddingId, setBentoAddingId] = useState<string | null>(null);
  const [bentoJustAddedId, setBentoJustAddedId] = useState<string | null>(null);

  const [wishlist, setWishlist] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('medicare_wishlist');
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });

  const toggleWishlist = (id: string) => {
    setWishlist((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      try {
        localStorage.setItem('medicare_wishlist', JSON.stringify(Array.from(next)));
      } catch {
        // Ignored
      }
      return next;
    });
  };

  // Fetch real categories from backend API
  const { data: apiCategories = [] } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: () => api.get<Category[]>('/categories'),
  });

  // Fetch medicines from backend API
  const {
    data: medicinesResponse,
    isLoading,
    isFetching,
  } = useQuery({
    queryKey: ['medicines', { search, category: categoryParam, requiresPrescription, sort, page }],
    queryFn: () =>
      api.get<{ medicines: Medicine[]; pagination: any }>('/medicines', {
        search: search || undefined,
        category: categoryParam && categoryParam !== 'all' ? categoryParam : undefined,
        requiresPrescription: requiresPrescription || undefined,
        sort,
        page,
        limit: 16,
      }),
  });

  // Fetch top rated trending products from backend API
  const { data: trendingResponse } = useQuery({
    queryKey: ['trendingMedicines'],
    queryFn: () => api.get<{ medicines: Medicine[] }>('/medicines?sort=rating&limit=4'),
  });

  // Total medicines count across all categories
  const totalAllCount = apiCategories.reduce((acc, cat) => acc + (cat.itemCount || 0), 0);
  const categoryCircles: CategoryCircleDisplay[] = buildCategoryDisplayList(apiCategories, totalAllCount);

  // Sync categoryParam to activeCategoryName
  useEffect(() => {
    if (!categoryParam || categoryParam === 'all') {
      setActiveCategoryName('All Products');
    } else {
      const matched = categoryCircles.find(
        (c) => c.slug.toLowerCase() === categoryParam.toLowerCase() || c.name.toLowerCase() === categoryParam.toLowerCase()
      );
      if (matched) {
        setActiveCategoryName(matched.name);
      } else {
        setActiveCategoryName(categoryParam.replace(/-/g, ' '));
      }
    }
  }, [categoryParam, categoryCircles]);

  const updateParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    next.set('page', '1');
    setSearchParams(next);
  };

  const handleCategoryClick = (catName: string, catSlug: string) => {
    setActiveCategoryName(catName);
    if (catSlug === 'all') {
      updateParam('category', null);
    } else {
      updateParam('category', catSlug);
    }
  };

  const handlePageChange = (newPage: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('page', String(newPage));
    setSearchParams(next);
    const targetElement = document.getElementById('catalog-products-section');
    if (targetElement) {
      targetElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleAddToCart = async (product: any, quantity: number = 1) => {
    const medId = product._id || product.id || product.slug;
    const title = product.name || product.title;
    const image = product.images?.[0] || product.image;
    const price = product.discountPrice || product.price;

    try {
      await addToCart(product, quantity);
    } catch {
      setIsOpen(true);
    }

    setToast({
      id: `${medId}-${Date.now()}`,
      title,
      image,
      price,
    });
  };

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  // Bento direct add
  const handleBentoAdd = async (e: React.MouseEvent, promo: PromoBentoItem) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      setBentoAddingId(promo.id);
      await handleAddToCart(promo, 1);
      setBentoJustAddedId(promo.id);
      setTimeout(() => setBentoJustAddedId(null), 2000);
    } finally {
      setBentoAddingId(null);
    }
  };

  // Curated fallback list
  const allCuratedList = [...GRID_MEDICINES, ...TRENDING_PRODUCTS];
  const filteredCuratedList = allCuratedList.filter((m) => {
    if (search) {
      const q = search.toLowerCase();
      const matchText =
        m.name.toLowerCase().includes(q) ||
        m.genericName.toLowerCase().includes(q) ||
        m.brand.toLowerCase().includes(q) ||
        m.clinicalIndication.toLowerCase().includes(q);
      if (!matchText) return false;
    }

    if (activeCategoryName !== 'All Products') {
      if (m.categoryTag !== activeCategoryName) return false;
    }

    if (requiresPrescription === 'true' && !m.requiresPrescription) return false;
    if (requiresPrescription === 'false' && m.requiresPrescription) return false;

    return true;
  });

  // Resilient live resolution:
  // Primary: Use real MongoDB API items whenever returned
  // Secondary fallback: Only if backend completely fails or returns null on initial cold load
  const apiItems = medicinesResponse?.medicines;
  const isApiLoaded = Array.isArray(apiItems);
  const pagination = medicinesResponse?.pagination;
  const totalPages = pagination?.totalPages || pagination?.pages || 1;
  const totalProductsCount = pagination?.total ?? (isApiLoaded ? apiItems.length : filteredCuratedList.length);

  const displayItems: (Medicine | MedicineShowcaseItem)[] = isApiLoaded
    ? apiItems
    : (isLoading ? [] : (!search && activeCategoryName === 'All Products' && !requiresPrescription ? filteredCuratedList : []));

  const trendingDisplay = (trendingResponse?.medicines && trendingResponse.medicines.length >= 4)
    ? trendingResponse.medicines
    : TRENDING_PRODUCTS;

  return (
    <div className="w-full bg-[#f8faf9]/50 min-h-screen py-6 sm:py-10 md:py-14">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 space-y-8 sm:space-y-12 md:space-y-16">

        {/* ========================================================= */}
        {/* 1. TOP HEADER & TRENDING PRODUCTS                         */}
        {/* ========================================================= */}
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 sm:mb-8">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 block mb-1">
                Medicare Certified Pharmacy
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#112d26] tracking-tight">
                Trending products <br className="hidden sm:inline" />for you!
              </h1>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto text-xs font-bold text-[#1c534c] bg-emerald-50/80 px-3 py-1.5 rounded-full border border-emerald-100">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>{totalProductsCount} Certified Medications Available</span>
            </div>
          </div>

          {/* 4 Trending Product Cards with Responsive Grid */}
          <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-6">
            {trendingDisplay.slice(0, 4).map((prod, idx) => (
              <MedicineCard
                key={prod._id || (prod as any).id || idx}
                product={prod}
                index={idx}
                onAddToCart={(p) => handleAddToCart(p, 1)}
                onQuickView={(p) => setQuickViewProduct(p)}
                isWishlisted={wishlist.has(prod._id || (prod as any).id)}
                onToggleWishlist={toggleWishlist}
              />
            ))}
          </div>
        </div>

        {/* ========================================================= */}
        {/* 2. PROMOTIONAL BENTO GRID                                 */}
        {/* ========================================================= */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6">
          {/* Left Large Bento: Daily Essentials */}
          {(() => {
            const promo = BENTO_PROMOS[0];
            const isAdding = bentoAddingId === promo.id;
            const justAdded = bentoJustAddedId === promo.id;

            return (
              <motion.div
                whileHover={{ y: -3 }}
                transition={{ duration: 0.3 }}
                className={`md:col-span-7 ${promo.bgGradient} rounded-2xl sm:rounded-[28px] border ${promo.borderClass} p-5 sm:p-7 md:p-8 flex flex-col justify-between relative overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 min-h-[220px] sm:min-h-[260px]`}
              >
                <div className="relative z-10 max-w-[65%] sm:max-w-[58%] space-y-2">
                  <span className="inline-block px-2.5 sm:px-3 py-1 bg-white/90 backdrop-blur-xs text-slate-800 font-extrabold text-[10px] sm:text-xs rounded-full shadow-xs">
                    {promo.discountText}
                  </span>
                  <h3 className="text-xl sm:text-2xl md:text-3xl font-black text-slate-900 tracking-tight leading-tight">
                    {promo.title}
                  </h3>
                  <div className="flex flex-wrap items-baseline gap-1.5 pt-0.5">
                    <span className="text-xl sm:text-2xl font-black text-slate-900">
                      {formatINR(promo.price)}
                    </span>
                    <span className="text-xs text-slate-500 font-medium">
                      {promo.subtitle}
                    </span>
                  </div>

                  <div className="pt-2 sm:pt-4">
                    <button
                      type="button"
                      onClick={(e) => handleBentoAdd(e, promo)}
                      disabled={isAdding}
                      className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs transition-all duration-200 ${
                        justAdded
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-950 hover:bg-emerald-900 text-white active:scale-95'
                      }`}
                    >
                      {justAdded ? <Check className="w-3.5 h-3.5" /> : <ShoppingBag className="w-3.5 h-3.5" />}
                      <span>{justAdded ? 'Added' : 'Add to cart'}</span>
                    </button>
                  </div>
                </div>

                <div className="absolute right-2 sm:right-6 bottom-2 top-2 w-[42%] sm:w-[45%] max-w-[240px] pointer-events-none select-none flex items-center justify-end">
                  <img
                    src={promo.image}
                    alt={promo.title}
                    loading="lazy"
                    className="max-h-[170px] sm:max-h-[220px] w-auto object-contain drop-shadow-md"
                  />
                </div>
              </motion.div>
            );
          })()}

          {/* Right Column Bento: Two Stacked Cards */}
          <div className="md:col-span-5 flex flex-col gap-4 sm:gap-6">
            {/* Right Top: Face Wash */}
            {(() => {
              const promo = BENTO_PROMOS[1];
              const isAdding = bentoAddingId === promo.id;
              const justAdded = bentoJustAddedId === promo.id;

              return (
                <motion.div
                  whileHover={{ y: -3 }}
                  transition={{ duration: 0.3 }}
                  className={`flex-1 ${promo.bgGradient} rounded-2xl sm:rounded-[28px] border ${promo.borderClass} p-5 sm:p-6 flex flex-col justify-between relative overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 min-h-[150px] sm:min-h-[160px]`}
                >
                  <div className="relative z-10 max-w-[62%] sm:max-w-[60%] pr-2 space-y-1.5">
                    <span className="inline-block px-2.5 py-0.5 bg-white/90 backdrop-blur-xs text-slate-800 font-extrabold text-[10px] rounded-full shadow-xs">
                      {promo.discountText}
                    </span>
                    <h4 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                      {promo.title}
                    </h4>
                    <div className="flex flex-wrap items-baseline gap-1">
                      <span className="text-base sm:text-lg font-black text-slate-900">
                        {formatINR(promo.price)}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium">
                        {promo.subtitle}
                      </span>
                    </div>

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={(e) => handleBentoAdd(e, promo)}
                        disabled={isAdding}
                        className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 shadow-2xs transition-all ${
                          justAdded
                            ? 'bg-emerald-600 text-white'
                            : 'bg-indigo-950 hover:bg-indigo-900 text-white active:scale-95'
                        }`}
                      >
                        {justAdded ? <Check className="w-3 h-3" /> : <ShoppingBag className="w-3 h-3" />}
                        <span>{justAdded ? 'Added' : 'Add to cart'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="absolute right-2 sm:right-4 bottom-2 top-2 w-[36%] sm:w-[42%] max-w-[150px] pointer-events-none select-none flex items-center justify-end">
                    <img
                      src={promo.image}
                      alt={promo.title}
                      loading="lazy"
                      className="max-h-[130px] sm:max-h-[140px] w-auto object-contain drop-shadow-md"
                    />
                  </div>
                </motion.div>
              );
            })()}

            {/* Right Bottom: Body Lotion */}
            {(() => {
              const promo = BENTO_PROMOS[2];
              const isAdding = bentoAddingId === promo.id;
              const justAdded = bentoJustAddedId === promo.id;

              return (
                <motion.div
                  whileHover={{ y: -3 }}
                  transition={{ duration: 0.3 }}
                  className={`flex-1 ${promo.bgGradient} rounded-2xl sm:rounded-[28px] border ${promo.borderClass} p-5 sm:p-6 flex flex-col justify-between relative overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 min-h-[150px] sm:min-h-[160px]`}
                >
                  <div className="relative z-10 max-w-[62%] sm:max-w-[60%] pr-2 space-y-1.5">
                    <span className="inline-block px-2.5 py-0.5 bg-white/90 backdrop-blur-xs text-slate-800 font-extrabold text-[10px] rounded-full shadow-xs">
                      {promo.discountText}
                    </span>
                    <h4 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                      {promo.title}
                    </h4>
                    <div className="flex flex-wrap items-baseline gap-1">
                      <span className="text-base sm:text-lg font-black text-slate-900">
                        {formatINR(promo.price)}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium">
                        {promo.subtitle}
                      </span>
                    </div>

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={(e) => handleBentoAdd(e, promo)}
                        disabled={isAdding}
                        className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 shadow-2xs transition-all ${
                          justAdded
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-950 hover:bg-amber-900 text-white active:scale-95'
                        }`}
                      >
                        {justAdded ? <Check className="w-3 h-3" /> : <ShoppingBag className="w-3 h-3" />}
                        <span>{justAdded ? 'Added' : 'Add to cart'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="absolute right-2 sm:right-4 bottom-2 top-2 w-[36%] sm:w-[42%] max-w-[150px] pointer-events-none select-none flex items-center justify-end">
                    <img
                      src={promo.image}
                      alt={promo.title}
                      loading="lazy"
                      className="max-h-[130px] sm:max-h-[140px] w-auto object-contain drop-shadow-md"
                    />
                  </div>
                </motion.div>
              );
            })()}
          </div>
        </div>

        {/* ========================================================= */}
        {/* 3. CATEGORY CIRCLES NAVIGATION BAR                        */}
        {/* ========================================================= */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Browse Formularies by Healthcare Focus
            </span>
            {activeCategoryName !== 'All Products' && (
              <button
                type="button"
                onClick={() => handleCategoryClick('All Products', 'all')}
                className="text-xs font-bold text-emerald-700 hover:text-emerald-800 transition-colors flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reset to All Products</span>
              </button>
            )}
          </div>

          <div className="relative">
            <div className="flex items-start gap-3 sm:gap-5 overflow-x-auto pb-3 pt-1 no-scrollbar scroll-smooth">
              {categoryCircles.map((cat) => {
                const isActive =
                  (cat.slug === 'all' && (!categoryParam || categoryParam === 'all')) ||
                  categoryParam.toLowerCase() === cat.slug.toLowerCase() ||
                  activeCategoryName.toLowerCase() === cat.name.toLowerCase();

                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleCategoryClick(cat.name, cat.slug)}
                    className="flex flex-col items-center group focus:outline-none flex-shrink-0 transition-transform active:scale-95 w-[76px] sm:w-[86px]"
                  >
                    <div
                      className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center transition-all duration-300 relative ${
                        cat.bgColor
                      } ${
                        isActive
                          ? 'ring-3 ring-[#1c534c] ring-offset-2 scale-105 shadow-md'
                          : 'shadow-2xs group-hover:scale-105 group-hover:shadow-sm'
                      }`}
                    >
                      <CategoryIcon
                        iconName={cat.iconName}
                        className={`w-6 h-6 sm:w-7 sm:h-7 transition-colors ${
                          isActive ? 'text-[#1c534c]' : cat.iconColor
                        }`}
                      />

                      {/* Product Count Badge */}
                      {cat.itemCount !== undefined && cat.itemCount > 0 && (
                        <span
                          className={`absolute -top-1 -right-1 px-1.5 py-0.5 text-[9px] font-extrabold rounded-full transition-colors ${
                            isActive
                              ? 'bg-[#1c534c] text-white shadow-xs'
                              : 'bg-white text-slate-700 border border-slate-200 shadow-2xs'
                          }`}
                        >
                          {cat.itemCount}
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-[11px] sm:text-xs text-center mt-2 font-medium leading-tight line-clamp-2 transition-colors ${
                        isActive
                          ? 'text-[#112d26] font-extrabold'
                          : 'text-slate-600 group-hover:text-slate-900'
                      }`}
                    >
                      {cat.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* 4. SEARCH, FILTER & SORT TOOLBAR                          */}
        {/* ========================================================= */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-3.5 bg-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-100 shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
          {/* Search Input */}
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="medicines-search-input"
              type="text"
              value={search}
              onChange={(e) => updateParam('search', e.target.value || null)}
              placeholder="Search by medicine, brand, salt..."
              className="w-full pl-10 pr-9 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition min-h-[42px]"
            />
            {search && (
              <button
                type="button"
                onClick={() => updateParam('search', null)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Quick Prescription Pills & Sort */}
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-between md:justify-end">
            <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl w-full sm:w-auto justify-center">
              <button
                type="button"
                onClick={() => updateParam('requiresPrescription', null)}
                className={`flex-1 sm:flex-initial min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  !requiresPrescription
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => updateParam('requiresPrescription', 'false')}
                className={`flex-1 sm:flex-initial min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  requiresPrescription === 'false'
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                OTC (No Rx)
              </button>
              <button
                type="button"
                onClick={() => updateParam('requiresPrescription', 'true')}
                className={`flex-1 sm:flex-initial min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  requiresPrescription === 'true'
                    ? 'bg-white text-amber-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Rx Required
              </button>
            </div>

            {/* Sort Dropdown */}
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                id="medicines-sort-select"
                value={sort}
                onChange={(e) => updateParam('sort', e.target.value)}
                className="w-full sm:w-auto min-h-[38px] px-3 py-2 bg-slate-50 border border-slate-200/80 rounded-xl text-xs text-slate-800 font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="newest">Newest Additions</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="rating">Top Customer Rated</option>
              </select>
            </div>
          </div>
        </div>

        {/* ========================================================= */}
        {/* 5. MAIN PRODUCT GRID WITH LIVE MONGO INVENTORY            */}
        {/* ========================================================= */}
        <div id="catalog-products-section" className="space-y-6 scroll-mt-20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h2 className="text-xl sm:text-2xl font-black text-[#112d26] tracking-tight">
                {activeCategoryName === 'All Products' ? 'Prescription & Daily Formularies' : activeCategoryName}
              </h2>
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 whitespace-nowrap">
                {totalProductsCount} {totalProductsCount === 1 ? 'product' : 'products'}
              </span>
              {isFetching && (
                <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin text-emerald-600" />
                  Updating...
                </span>
              )}
            </div>

            {(search || requiresPrescription || activeCategoryName !== 'All Products') && (
              <button
                type="button"
                onClick={() => {
                  setActiveCategoryName('All Products');
                  setSearchParams({});
                }}
                className="text-xs font-bold text-emerald-700 hover:text-emerald-800 transition"
              >
                Clear all filters
              </button>
            )}
          </div>

          {isLoading && displayItems.length === 0 ? (
            <LoadingState message="Loading certified medicine inventory..." />
          ) : displayItems.length === 0 ? (
            <div className="p-8 sm:p-14 text-center bg-white rounded-3xl border border-slate-100 space-y-4">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
                <ShoppingBag className="w-7 h-7" />
              </div>
              <h4 className="text-lg font-bold text-slate-900">No Medications Found</h4>
              <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
                No products match your current filters. Try searching by active pharmaceutical ingredient or resetting the category filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveCategoryName('All Products');
                  setSearchParams({});
                }}
                className="min-h-[42px] px-5 py-2.5 bg-[#1c534c] hover:bg-[#123934] text-white text-xs font-bold rounded-xl transition shadow-xs"
              >
                View Full Formularies
              </button>
            </div>
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-6"
            >
              <AnimatePresence mode="popLayout">
                {displayItems.map((med, idx) => (
                  <MedicineCard
                    key={med._id || (med as any).id || idx}
                    product={med}
                    index={idx}
                    onAddToCart={(p) => handleAddToCart(p, 1)}
                    onQuickView={(p) => setQuickViewProduct(p)}
                    isWishlisted={wishlist.has(med._id || (med as any).id)}
                    onToggleWishlist={toggleWishlist}
                  />
                ))}
              </AnimatePresence>
            </motion.div>
          )}

          {/* Interactive Responsive Pagination Bar */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-6 border-t border-slate-100">
              <span className="text-xs font-medium text-slate-500 order-2 sm:order-1">
                Showing {Math.min((page - 1) * 16 + 1, totalProductsCount)} to{' '}
                {Math.min(page * 16, totalProductsCount)} of {totalProductsCount} medications
              </span>

              <div className="flex items-center gap-1.5 order-1 sm:order-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => handlePageChange(page - 1)}
                  className="min-w-[38px] min-h-[38px] p-2 border border-slate-200 rounded-xl disabled:opacity-30 disabled:cursor-not-allowed hover:bg-slate-50 transition flex items-center justify-center text-slate-700"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => {
                  // Only show nearby pages on mobile to avoid overcrowding
                  const isCurrent = p === page;
                  const isNear = Math.abs(p - page) <= 1 || p === 1 || p === totalPages;

                  if (!isNear && totalPages > 5) {
                    if (p === 2 || p === totalPages - 1) {
                      return (
                        <span key={p} className="px-1 text-slate-400 text-xs">
                          ...
                        </span>
                      );
                    }
                    return null;
                  }

                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handlePageChange(p)}
                      className={`min-w-[38px] min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center justify-center ${
                        isCurrent
                          ? 'bg-[#1c534c] text-white shadow-xs'
                          : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}

                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => handlePageChange(page + 1)}
                  className="min-w-[38px] min-h-[38px] p-2 border border-slate-200 rounded-xl disabled:opacity-30 disabled:cursor-not-allowed hover:bg-slate-50 transition flex items-center justify-center text-slate-700"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

      </div>

      {/* Quick View Modal */}
      <MedicineQuickViewModal
        product={quickViewProduct}
        isOpen={Boolean(quickViewProduct)}
        onClose={() => setQuickViewProduct(null)}
        onAddToCart={handleAddToCart}
        isWishlisted={quickViewProduct ? wishlist.has('id' in quickViewProduct ? (quickViewProduct as any).id : (quickViewProduct as any)._id) : false}
        onToggleWishlist={toggleWishlist}
      />

      {/* Floating Animated Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-4 left-3 right-3 sm:left-auto sm:bottom-6 sm:right-6 z-50 bg-slate-950/95 backdrop-blur-md text-white rounded-2xl p-3.5 sm:p-4 shadow-2xl border border-white/10 flex items-center gap-3.5 sm:max-w-md"
          >
            {toast.image ? (
              <img
                src={toast.image}
                alt={toast.title}
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = 'https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?auto=format&fit=crop&q=80&w=400';
                }}
                className="w-12 h-12 rounded-xl object-contain bg-white/10 p-1 border border-white/10 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                <Check className="w-5 h-5" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                Added to cart
              </span>
              <p className="text-xs font-bold text-white truncate">{toast.title}</p>
              <p className="text-xs font-black text-emerald-300">{formatINR(toast.price)}</p>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg transition shrink-0"
            >
              View Cart
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
