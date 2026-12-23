'use strict';

const KINDS = ['shoe', 'laces', 'socks', 'care', 'insoles', 'kids'];
const CATEGORIES = [
    { kind: 'shoe', title: 'Shoes', href: '/shoes', description: 'Compare all-in prices by model and size.' },
    { kind: 'laces', title: 'Laces', href: '/laces', description: 'Find a starting length and explore lacing methods.' },
    { kind: 'socks', title: 'Socks', href: '/socks', description: 'Use each sock brand’s own shoe-size chart.' },
    { kind: 'care', title: 'Shoe care', href: '/care', description: 'Care notes by upper material, with manufacturer sources.' },
    { kind: 'insoles', title: 'Insoles', href: '/products?kind=insoles', description: 'Compatibility and prices will appear when verified sources are available.' },
    { kind: 'kids', title: 'Kids & baby', href: '/kids', description: 'Measure first, then compare manufacturer size charts.' },
];

const METHODS = {
    'criss-cross': 'Criss Cross',
    'bow-tie': 'Bow Tie / Army',
};

function laceLength({ eyeletPairs, method = 'criss-cross', horizontalCm = 3.5, verticalCm = 2.5, endsCm = 25 } = {}) {
    const p = Number(eyeletPairs), h = Number(horizontalCm), v = Number(verticalCm), l = Number(endsCm);
    if (!Number.isInteger(p) || p < 2 || p > 16 || !Number.isFinite(h) || h < 0.5 || h > 12 || !Number.isFinite(v) || v < 0.5 || v > 12 || !Number.isFinite(l) || l < 5 || l > 80) return null;
    let cm;
    if (method === 'criss-cross') cm = 2 * (h + (p - 1) * Math.hypot(h, v) + l);
    else if (method === 'bow-tie') cm = 2 * (h + v * Math.floor(p / 2) + Math.hypot(h, v) * Math.floor((p - 1) / 2) + l);
    else return null;
    return { method, method_name: METHODS[method], eyelet_pairs: p, cm: Math.ceil(cm / 5) * 5, inches: Math.ceil((cm / 2.54) / 2) * 2, assumptions: { horizontal_cm: h, vertical_cm: v, ends_cm: l }, source: { name: "Ian's Shoelace Site", url: 'https://www.fieggen.com/shoelace/lengthformulas.htm' } };
}

const SOCK_CHARTS = {
    men: [ [3, 5, 'S'], [5.5, 7.5, 'M'], [8, 9.5, 'L'], [10, 12, 'XL'] ],
    women: [ [4.5, 7, 'S'], [7.5, 9.5, 'M'], [10, 11.5, 'L'], [12, 14, 'XL'] ],
    kids: [ [9, 11.5, 'S'], [12, 14.5, 'M'], [3, 6, 'L'] ],
};

function sizeConvert({ system, size, brand = 'darn-tough' } = {}) {
    const chart = Object.hasOwn(SHOE_CHARTS, brand) ? SHOE_CHARTS[brand] : null;
    if (chart) return Object.hasOwn(chart.systems, system) && size != null ? shoeSizeCompare(chart, brand, system, size) : null;
    const value = Number(size);
    if (!Number.isFinite(value) || !system) return null;
    if (brand === 'darn-tough' && ['men', 'women', 'kids'].includes(system)) {
        let range;
        if (system === 'kids') {
            const label = value >= 9 && value <= 11.5 ? 'S' : ([12, 13, 1, 1.5, 2, 2.5].includes(value) ? 'M' : value >= 3 && value <= 6 ? 'L' : null);
            range = label ? [0, 0, label] : null;
        } else range = SOCK_CHARTS[system].find(([min, max]) => value >= min && value <= max);
        return { brand, system, input_size: String(size), conversions: range ? [{ system: 'sock', size: range[2] }] : [], source: { name: 'Darn Tough sock size chart', url: 'https://darntough.com/pages/size-chart' }, ...ESTIMATE };
    }
    return null;
}

// Every chart answer is the maker's chart, read as an estimate: it is not a fit someone confirmed, and it says nothing
// about which sizes a store has (that is the offers table on a model's page).
const ESTIMATE = {
    basis: 'estimate', fit_confirmed: false, stock_checked: false,
    note: 'An estimate from the maker’s own chart. It is not a confirmed fit, and it does not mean a store has this size.',
};

// A shoe maker's own size chart, one column per size, copied from the cited page on the day it was checked. A system
// the chart leaves blank is null. Shoes never maps one brand's size from another brand's chart.
const SHOE_CHARTS = {
    nike: {
        name: 'Nike',
        source: { name: 'Nike men’s shoe size chart', url: 'https://www.nike.com/size-fit/mens-footwear', checked: '2026-12-23' },
        systems: {
            'us-men': { label: 'US men', sizes: ['3.5', '4', '4.5', '5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10', '10.5', '11', '11.5', '12', '12.5', '13', '13.5', '14', '14.5', '15', '15.5', '16', '16.5', '17', '17.5', '18', '18.5', '19', '19.5', '20', '20.5', '21', '21.5', '22'] },
            'us-women': { label: 'US women', sizes: ['5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10', '10.5', '11', '11.5', '12', '12.5', '13', '13.5', '14', '14.5', '15', '15.5', '16', '16.5', '17', '17.5', '18', '18.5', '19', '19.5', '20', '20.5', '21', '21.5', '22', '22.5', '23', '23.5'] },
            'us-kids': { label: 'US kids', sizes: ['3.5Y', '4Y', '4.5Y', '5Y', '5.5Y', '6Y', '6.5Y', '7Y'] },
            uk: { label: 'UK', sizes: ['3', '3.5', '4', '4.5', '5', '5.5', '6', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10', '10.5', '11', '11.5', '12', '12.5', '13', '13.5', '14', '14.5', '15', '15.5', '16', '16.5', '17', '17.5', '18', '18.5', '19', '19.5', '20', '20.5', '21'] },
            eu: { label: 'EU', sizes: ['35.5', '36', '36.5', '37.5', '38', '38.5', '39', '40', '40.5', '41', '42', '42.5', '43', '44', '44.5', '45', '45.5', '46', '47', '47.5', '48', '48.5', '49', '49.5', '50', '50.5', '51', '51.5', '52', '52.5', '53', '53.5', '54', '54.5', '55', '55.5', '56', '56.5'] },
            cm: { label: 'CM / JP', sizes: ['22.5', '23', '23.5', '23.5', '24', '24', '24.5', '25', '25.5', '26', '26.5', '27', '27.5', '28', '28.5', '29', '29.5', '30', '30.5', '31', '31.5', '32', '32.5', '33', '33.5', '34', '34.5', '35', '35.5', '36', '36.5', '37', '37.5', '38', '38.5', '39', '39.5', '40'] },
        },
        footLengthIn: ['8 1/2', '8 11/16', '8 13/16', '9', '9 3/16', '9 5/16', '9 1/2', '9 11/16', '9 13/16', '10', '10 3/16', '10 5/16', '10 1/2', '10 11/16', '10 13/16', '11', '11 3/16', '11 5/16', '11 1/2', '11 11/16', '11 13/16', '12', '12 3/16', '12 5/16', '12 1/2', '12 11/16', '12 13/16', '13', '13 3/16', '13 5/16', '13 1/2', '13 11/16', '13 13/16', '14', '14 3/16', '14 5/16', '14 1/2', '14 11/16'],
    },
};

/** One brand's own chart, every column that lists this size. Two columns can share one (Nike lists UK 6 at US men 6.5 and 7). */
function shoeSizeCompare(chart, brand, system, size) {
    const value = Number(String(size).trim().replace(/y$/i, ''));
    if (!String(size).trim() || !Number.isFinite(value)) return null;
    const at = [];
    chart.systems[system].sizes.forEach((s, i) => { if (Number(s.replace(/y$/i, '')) === value) at.push(i); });
    const columns = at.map((i) => ({
        sizes: Object.entries(chart.systems).map(([key, sys]) => ({ system: key, label: sys.label, size: sys.sizes[i] || null })),
        foot_length_in: chart.footLengthIn[i] || null,
    }));
    const conversions = columns.flatMap((c) => c.sizes.filter((s) => s.system !== system && s.size));
    return { brand, brand_name: chart.name, system, input_size: String(size), conversions, columns, ambiguous: columns.length > 1, source: chart.source, other_brands: 'not_held', ...ESTIMATE };
}

const SIZE_SYSTEMS = Object.fromEntries(Object.entries(SHOE_CHARTS).map(([brand, c]) => [brand, Object.entries(c.systems).map(([key, s]) => ({ key, label: s.label }))]));

function asProduct(model, facts = []) {
    return {
        id: model.slug, kind: 'shoe', title: `${model.brand} ${model.model}`, brand: model.brand, model: model.model,
        url: `/shoe/${encodeURIComponent(model.slug)}`, image: null, sizes: [], materials: [], uses: [],
        source: { name: 'OpenVibe.Deals', url: 'https://openvibe.deals' }, checked_at: model.first_seen || new Date(0).toISOString(),
        facts: facts.map((fact) => ({ name: fact.label, value: fact.value, source: { name: fact.source_name, url: fact.source_url } })),
    };
}

module.exports = { KINDS, CATEGORIES, laceLength, sizeConvert, asProduct, SHOE_CHARTS, SIZE_SYSTEMS };
