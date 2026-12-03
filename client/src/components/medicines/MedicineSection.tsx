import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowUpRight,
  ArrowRight,
  ShoppingBag,
  Check,
  Search,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../api/client';
import { Medicine, Category } from '../../types';
import {
  MedicineShowcaseItem,
  PromoBentoItem,
  TRENDING_PRODUCTS,
  BENTO_PROMOS,
  GRID_MEDICINES,
} from './medicineData';
import {
  CategoryIcon,
  buildCategoryDisplayList,
  CategoryCircleDisplay,
} from './categoryHelper';
import { MedicineCard } from './MedicineCard';
import { MedicineQuickViewModal } from './MedicineQuickViewModal';
import { useCartStore } from '../../store/cartStore';
import { formatINR } from '../../utils/currency';

interface ToastNotification {
  id: string;
  title: string;
  image?: string;
  price: number;
}

export const MedicineSection: React.FC = () => {
  const { addToCart, setIsOpen } = useCartStore();

  const [activeCategory, setActiveCategory] = useState<string>('All Products');
  const [activeCategorySlug, setActiveCategorySlug] = useState<string>('all');
  const [quickViewProduct, setQuickViewProduct] = useState<MedicineShowcaseItem | PromoBentoItem | Medicine | null>(null);
  const [wishlist, setWishlist] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('medicare_wishlist');
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [toast, setToast] = useState<ToastNotification | null>(null);
  const [bentoAddingId, setBentoAddingId] = useState<string | null>(null);
  const [bentoJustAddedId, setBentoJustAddedId] = useState<string | null>(null);

  // Sync wishlist to localStorage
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

  // 1. Fetch real categories from backend
  const { data: apiCategories = [] } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: () => api.get<Category[]>('/categories'),
  });

  const totalAllCount = apiCategories.reduce((acc, cat) => acc + (cat.itemCount || 0), 0);
  const categoryCircles: CategoryCircleDisplay[] = buildCategoryDisplayList(apiCategories, totalAllCount);

  // 2. Fetch trending top-rated medicines from backend
  const { data: trendingResponse } = useQuery({
    queryKey: ['trendingMedicines'],
    queryFn: () => api.get<{ medicines: Medicine[] }>('/medicines?sort=rating&limit=4'),
  });

  // 3. Fetch lower grid medicines for selected category
  const { data: gridResponse, isLoading: isGridLoading } = useQuery({
    queryKey: ['homeGridMedicines', activeCategorySlug],
    queryFn: () =>
      api.get<{ medicines: Medicine[] }>('/medicines', {
        category: activeCategorySlug !== 'all' ? activeCategorySlug : undefined,
        limit: 8,
        sort: 'newest',
      }),
  });

  // Trending products resolution
  const trendingProducts: (Medicine | MedicineShowcaseItem)[] =
    trendingResponse?.medicines && trendingResponse.medicines.length >= 4
      ? trendingResponse.medicines
      : TRENDING_PRODUCTS;

  // Lower grid products resolution: Live MongoDB items first, curated fallback second
  const liveGridMedicines = gridResponse?.medicines;
  const isGridLoaded = Array.isArray(liveGridMedicines);
  const filteredCuratedGrid = GRID_MEDICINES.filter((item) => {
    if (activeCategory === 'All Products') return true;
    return item.categoryTag === activeCategory;
  });

  const displayGridProducts: (Medicine | MedicineShowcaseItem)[] = isGridLoaded
    ? liveGridMedicines
    : (isGridLoading ? [] : filteredCuratedGrid);

  const handleCategoryClick = (cat: CategoryCircleDisplay) => {
    setActiveCategory(cat.name);
    setActiveCategorySlug(cat.slug);
  };

  // Add to cart handler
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

  // Handle bento direct add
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

  return (
    <section id="medicines-store" className="w-full bg-[#f8faf9]/50 py-8 sm:py-14 md:py-16 relative">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 space-y-10 sm:space-y-14 md:space-y-16">
        
        {/* ========================================================= */}
        {/* 1. TOP HEADER & TRENDING PRODUCTS                         */}
        {/* ========================================================= */}
        <div>
          {/* Header Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 sm:mb-8">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 block mb-1">
                Medicare Verified Catalog
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-[#112d26] tracking-tight">
                Trending products <br className="hidden sm:inline" />for you!
              </h2>
            </div>
            <Link
              to="/medicines"
              className="group inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#1c534c] hover:text-[#112d26] transition-colors self-start sm:self-auto"
            >
              <span>See all Products</span>
              <ArrowUpRight className="w-4 h-4 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </Link>
          </div>

          {/* 4 Trending Product Cards with Responsive Grid */}
          <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-6">
            {trendingProducts.slice(0, 4).map((prod, idx) => (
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
          {/* Left Large Banner: BloodFlow Plus */}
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
            {activeCategory !== 'All Products' && (
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('All Products');
                  setActiveCategorySlug('all');
                }}
                className="text-xs font-bold text-emerald-700 hover:text-emerald-800 transition-colors flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reset to All</span>
              </button>
            )}
          </div>

          {/* Horizontal scroll container on mobile, wrapped flex on desktop */}
          <div className="relative">
            <div className="flex items-start gap-3 sm:gap-5 overflow-x-auto pb-3 pt-1 no-scrollbar scroll-smooth">
              {categoryCircles.map((cat) => {
                const isActive =
                  (cat.slug === 'all' && activeCategorySlug === 'all') ||
                  activeCategorySlug.toLowerCase() === cat.slug.toLowerCase() ||
                  activeCategory.toLowerCase() === cat.name.toLowerCase();

                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleCategoryClick(cat)}
                    className="flex flex-col items-center group focus:outline-none flex-shrink-0 transition-transform active:scale-95 w-[76px] sm:w-[86px]"
                  >
                    {/* Circle Icon Badge */}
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

                    {/* Category Label */}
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
        {/* 4. MAIN PRODUCT GRID WITH LIVE MONGO MEDICINES            */}
        {/* ========================================================= */}
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h3 className="text-xl sm:text-2xl font-black text-[#112d26] tracking-tight">
                {activeCategory === 'All Products' ? 'Certified Formularies & Daily Essentials' : activeCategory}
              </h3>
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 whitespace-nowrap">
                {displayGridProducts.length} items
              </span>
            </div>

            <Link
              to={activeCategorySlug !== 'all' ? `/medicines?category=${activeCategorySlug}` : '/medicines'}
              className="text-xs font-bold text-slate-500 hover:text-emerald-700 transition-colors flex items-center gap-1 whitespace-nowrap"
            >
              Browse entire pharmacy catalog <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Grid Container */}
          {displayGridProducts.length === 0 && !isGridLoading ? (
            <div className="p-8 sm:p-12 text-center bg-white rounded-3xl border border-slate-100 space-y-3">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <Search className="w-6 h-6" />
              </div>
              <h4 className="text-base font-bold text-slate-900">
                No items currently found in {activeCategory}
              </h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Our licensed pharmaceutical staff regularly replenishes inventory. Explore all items or search by salt name.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('All Products');
                  setActiveCategorySlug('all');
                }}
                className="px-4 py-2 bg-[#1c534c] hover:bg-[#123934] text-white text-xs font-bold rounded-xl transition"
              >
                View All Formularies
              </button>
            </div>
          ) : (
            <motion.div
              layout
              className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-6"
            >
              <AnimatePresence mode="popLayout">
                {displayGridProducts.map((prod, idx) => (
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
              </AnimatePresence>
            </motion.div>
          )}
        </div>

        {/* View All Medications Catalog CTA footer */}
        <div className="pt-2 sm:pt-4 text-center">
          <Link
            to="/medicines"
            id="browse-all-pharmacy-btn"
            className="min-h-[46px] w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 sm:px-8 py-3.5 rounded-2xl bg-[#1c534c] hover:bg-[#133c36] text-white text-xs sm:text-sm font-bold transition shadow-md shadow-[#1c534c]/20 hover:scale-[1.02] active:scale-95"
          >
            <span>Explore Complete Medicare Catalog ({totalAllCount > 0 ? `${totalAllCount}+ Products` : 'All Products'})</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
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
            <div className="flex-1 min-w-0 pr-2">
              <span className="text-[10px] font-bold uppercase text-emerald-400 block tracking-wider">
                Added to cart
              </span>
              <p className="text-xs font-bold text-white truncate">{toast.title}</p>
              <p className="text-[11px] text-slate-400 font-semibold">{formatINR(toast.price)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setToast(null);
                setIsOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition-colors shrink-0"
            >
              View Cart
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
