/**
 * @fileoverview The surahs and hizbs every database needs. Demo data is in seederFunctions.js.
 */

const { log, error: logError } = require('../main/logger');

const surahs = [
  { id: 1, name_ar: 'الفاتحة', name_en: 'Al-Fatiha', revelation_type: 'Meccan', verse_count: 7 },
  { id: 2, name_ar: 'البقرة', name_en: 'Al-Baqarah', revelation_type: 'Medinan', verse_count: 286 },
  {
    id: 3,
    name_ar: 'آل عمران',
    name_en: 'Aal-E-Imran',
    revelation_type: 'Medinan',
    verse_count: 200,
  },
  { id: 4, name_ar: 'النساء', name_en: 'An-Nisa', revelation_type: 'Medinan', verse_count: 176 },
  { id: 5, name_ar: 'المائدة', name_en: 'Al-Maidah', revelation_type: 'Medinan', verse_count: 120 },
  { id: 6, name_ar: 'الأنعام', name_en: 'Al-Anam', revelation_type: 'Meccan', verse_count: 165 },
  { id: 7, name_ar: 'الأعراف', name_en: 'Al-Araf', revelation_type: 'Meccan', verse_count: 206 },
  { id: 8, name_ar: 'الأنفال', name_en: 'Al-Anfal', revelation_type: 'Medinan', verse_count: 75 },
  { id: 9, name_ar: 'التوبة', name_en: 'At-Tawbah', revelation_type: 'Medinan', verse_count: 129 },
  { id: 10, name_ar: 'يونس', name_en: 'Yunus', revelation_type: 'Meccan', verse_count: 109 },
  { id: 11, name_ar: 'هود', name_en: 'Hud', revelation_type: 'Meccan', verse_count: 123 },
  { id: 12, name_ar: 'يوسف', name_en: 'Yusuf', revelation_type: 'Meccan', verse_count: 111 },
  { id: 13, name_ar: 'الرعد', name_en: 'Ar-Rad', revelation_type: 'Medinan', verse_count: 43 },
  { id: 14, name_ar: 'إبراهيم', name_en: 'Ibrahim', revelation_type: 'Meccan', verse_count: 52 },
  { id: 15, name_ar: 'الحجر', name_en: 'Al-Hijr', revelation_type: 'Meccan', verse_count: 99 },
  { id: 16, name_ar: 'النحل', name_en: 'An-Nahl', revelation_type: 'Meccan', verse_count: 128 },
  { id: 17, name_ar: 'الإسراء', name_en: 'Al-Isra', revelation_type: 'Meccan', verse_count: 111 },
  { id: 18, name_ar: 'الكهف', name_en: 'Al-Kahf', revelation_type: 'Meccan', verse_count: 110 },
  { id: 19, name_ar: 'مريم', name_en: 'Maryam', revelation_type: 'Meccan', verse_count: 98 },
  { id: 20, name_ar: 'طه', name_en: 'Taha', revelation_type: 'Meccan', verse_count: 135 },
  {
    id: 21,
    name_ar: 'الأنبياء',
    name_en: 'Al-Anbiya',
    revelation_type: 'Meccan',
    verse_count: 112,
  },
  { id: 22, name_ar: 'الحج', name_en: 'Al-Hajj', revelation_type: 'Medinan', verse_count: 78 },
  {
    id: 23,
    name_ar: 'المؤمنون',
    name_en: 'Al-Muminun',
    revelation_type: 'Meccan',
    verse_count: 118,
  },
  { id: 24, name_ar: 'النور', name_en: 'An-Nur', revelation_type: 'Medinan', verse_count: 64 },
  { id: 25, name_ar: 'الفرقان', name_en: 'Al-Furqan', revelation_type: 'Meccan', verse_count: 77 },
  {
    id: 26,
    name_ar: 'الشعراء',
    name_en: 'Ash-Shuara',
    revelation_type: 'Meccan',
    verse_count: 227,
  },
  { id: 27, name_ar: 'النمل', name_en: 'An-Naml', revelation_type: 'Meccan', verse_count: 93 },
  { id: 28, name_ar: 'القصص', name_en: 'Al-Qasas', revelation_type: 'Meccan', verse_count: 88 },
  {
    id: 29,
    name_ar: 'العنكبوت',
    name_en: 'Al-Ankabut',
    revelation_type: 'Meccan',
    verse_count: 69,
  },
  { id: 30, name_ar: 'الروم', name_en: 'Ar-Rum', revelation_type: 'Meccan', verse_count: 60 },
  { id: 31, name_ar: 'لقمان', name_en: 'Luqman', revelation_type: 'Meccan', verse_count: 34 },
  { id: 32, name_ar: 'السجدة', name_en: 'As-Sajdah', revelation_type: 'Meccan', verse_count: 30 },
  { id: 33, name_ar: 'الأحزاب', name_en: 'Al-Ahzab', revelation_type: 'Medinan', verse_count: 73 },
  { id: 34, name_ar: 'سبأ', name_en: 'Saba', revelation_type: 'Meccan', verse_count: 54 },
  { id: 35, name_ar: 'فاطر', name_en: 'Fatir', revelation_type: 'Meccan', verse_count: 45 },
  { id: 36, name_ar: 'يس', name_en: 'Ya-Sin', revelation_type: 'Meccan', verse_count: 83 },
  { id: 37, name_ar: 'الصافات', name_en: 'As-Saffat', revelation_type: 'Meccan', verse_count: 182 },
  { id: 38, name_ar: 'ص', name_en: 'Sad', revelation_type: 'Meccan', verse_count: 88 },
  { id: 39, name_ar: 'الزمر', name_en: 'Az-Zumar', revelation_type: 'Meccan', verse_count: 75 },
  { id: 40, name_ar: 'غافر', name_en: 'Ghafir', revelation_type: 'Meccan', verse_count: 85 },
  { id: 41, name_ar: 'فصلت', name_en: 'Fussilat', revelation_type: 'Meccan', verse_count: 54 },
  { id: 42, name_ar: 'الشورى', name_en: 'Ash-Shura', revelation_type: 'Meccan', verse_count: 53 },
  { id: 43, name_ar: 'الزخرف', name_en: 'Az-Zukhruf', revelation_type: 'Meccan', verse_count: 89 },
  { id: 44, name_ar: 'الدخان', name_en: 'Ad-Dukhan', revelation_type: 'Meccan', verse_count: 59 },
  {
    id: 45,
    name_ar: 'الجاثية',
    name_en: 'Al-Jathiyah',
    revelation_type: 'Meccan',
    verse_count: 37,
  },
  { id: 46, name_ar: 'الأحقاف', name_en: 'Al-Ahqaf', revelation_type: 'Meccan', verse_count: 35 },
  { id: 47, name_ar: 'محمد', name_en: 'Muhammad', revelation_type: 'Medinan', verse_count: 38 },
  { id: 48, name_ar: 'الفتح', name_en: 'Al-Fath', revelation_type: 'Medinan', verse_count: 29 },
  {
    id: 49,
    name_ar: 'الحجرات',
    name_en: 'Al-Hujurat',
    revelation_type: 'Medinan',
    verse_count: 18,
  },
  { id: 50, name_ar: 'ق', name_en: 'Qaf', revelation_type: 'Meccan', verse_count: 45 },
  {
    id: 51,
    name_ar: 'الذاريات',
    name_en: 'Adh-Dhariyat',
    revelation_type: 'Meccan',
    verse_count: 60,
  },
  { id: 52, name_ar: 'الطور', name_en: 'At-Tur', revelation_type: 'Meccan', verse_count: 49 },
  { id: 53, name_ar: 'النجم', name_en: 'An-Najm', revelation_type: 'Meccan', verse_count: 62 },
  { id: 54, name_ar: 'القمر', name_en: 'Al-Qamar', revelation_type: 'Meccan', verse_count: 55 },
  { id: 55, name_ar: 'الرحمن', name_en: 'Ar-Rahman', revelation_type: 'Medinan', verse_count: 78 },
  { id: 56, name_ar: 'الواقعة', name_en: 'Al-Waqiah', revelation_type: 'Meccan', verse_count: 96 },
  { id: 57, name_ar: 'الحديد', name_en: 'Al-Hadid', revelation_type: 'Medinan', verse_count: 29 },
  {
    id: 58,
    name_ar: 'المجادلة',
    name_en: 'Al-Mujadila',
    revelation_type: 'Medinan',
    verse_count: 22,
  },
  { id: 59, name_ar: 'الحشر', name_en: 'Al-Hashr', revelation_type: 'Medinan', verse_count: 24 },
  {
    id: 60,
    name_ar: 'الممتحنة',
    name_en: 'Al-Mumtahanah',
    revelation_type: 'Medinan',
    verse_count: 13,
  },
  { id: 61, name_ar: 'الصف', name_en: 'As-Saff', revelation_type: 'Medinan', verse_count: 14 },
  { id: 62, name_ar: 'الجمعة', name_en: 'Al-Jumuah', revelation_type: 'Medinan', verse_count: 11 },
  {
    id: 63,
    name_ar: 'المنافقون',
    name_en: 'Al-Munafiqun',
    revelation_type: 'Medinan',
    verse_count: 11,
  },
  {
    id: 64,
    name_ar: 'التغابن',
    name_en: 'At-Taghabun',
    revelation_type: 'Medinan',
    verse_count: 18,
  },
  { id: 65, name_ar: 'الطلاق', name_en: 'At-Talaq', revelation_type: 'Medinan', verse_count: 12 },
  { id: 66, name_ar: 'التحريم', name_en: 'At-Tahrim', revelation_type: 'Medinan', verse_count: 12 },
  { id: 67, name_ar: 'الملك', name_en: 'Al-Mulk', revelation_type: 'Meccan', verse_count: 30 },
  { id: 68, name_ar: 'القلم', name_en: 'Al-Qalam', revelation_type: 'Meccan', verse_count: 52 },
  { id: 69, name_ar: 'الحاقة', name_en: 'Al-Haqqah', revelation_type: 'Meccan', verse_count: 52 },
  { id: 70, name_ar: 'المعارج', name_en: 'Al-Maarij', revelation_type: 'Meccan', verse_count: 44 },
  { id: 71, name_ar: 'نوح', name_en: 'Nuh', revelation_type: 'Meccan', verse_count: 28 },
  { id: 72, name_ar: 'الجن', name_en: 'Al-Jinn', revelation_type: 'Meccan', verse_count: 28 },
  {
    id: 73,
    name_ar: 'المزمل',
    name_en: 'Al-Muzzammil',
    revelation_type: 'Meccan',
    verse_count: 20,
  },
  {
    id: 74,
    name_ar: 'المدثر',
    name_en: 'Al-Muddaththir',
    revelation_type: 'Meccan',
    verse_count: 56,
  },
  { id: 75, name_ar: 'القيامة', name_en: 'Al-Qiyamah', revelation_type: 'Meccan', verse_count: 40 },
  { id: 76, name_ar: 'الإنسان', name_en: 'Al-Insan', revelation_type: 'Medinan', verse_count: 31 },
  {
    id: 77,
    name_ar: 'المرسلات',
    name_en: 'Al-Mursalat',
    revelation_type: 'Meccan',
    verse_count: 50,
  },
  { id: 78, name_ar: 'النبأ', name_en: 'An-Naba', revelation_type: 'Meccan', verse_count: 40 },
  { id: 79, name_ar: 'النازعات', name_en: 'An-Naziat', revelation_type: 'Meccan', verse_count: 46 },
  { id: 80, name_ar: 'عبس', name_en: 'Abasa', revelation_type: 'Meccan', verse_count: 42 },
  { id: 81, name_ar: 'التكوير', name_en: 'At-Takwir', revelation_type: 'Meccan', verse_count: 29 },
  {
    id: 82,
    name_ar: 'الإنفطار',
    name_en: 'Al-Infitar',
    revelation_type: 'Meccan',
    verse_count: 19,
  },
  {
    id: 83,
    name_ar: 'المطففين',
    name_en: 'Al-Mutaffifin',
    revelation_type: 'Meccan',
    verse_count: 36,
  },
  {
    id: 84,
    name_ar: 'الإنشقاق',
    name_en: 'Al-Inshiqaq',
    revelation_type: 'Meccan',
    verse_count: 25,
  },
  { id: 85, name_ar: 'البروج', name_en: 'Al-Buruj', revelation_type: 'Meccan', verse_count: 22 },
  { id: 86, name_ar: 'الطارق', name_en: 'At-Tariq', revelation_type: 'Meccan', verse_count: 17 },
  { id: 87, name_ar: 'الأعلى', name_en: 'Al-Ala', revelation_type: 'Meccan', verse_count: 19 },
  {
    id: 88,
    name_ar: 'الغاشية',
    name_en: 'Al-Ghashiyah',
    revelation_type: 'Meccan',
    verse_count: 26,
  },
  { id: 89, name_ar: 'الفجر', name_en: 'Al-Fajr', revelation_type: 'Meccan', verse_count: 30 },
  { id: 90, name_ar: 'البلد', name_en: 'Al-Balad', revelation_type: 'Meccan', verse_count: 20 },
  { id: 91, name_ar: 'الشمس', name_en: 'Ash-Shams', revelation_type: 'Meccan', verse_count: 15 },
  { id: 92, name_ar: 'الليل', name_en: 'Al-Layl', revelation_type: 'Meccan', verse_count: 21 },
  { id: 93, name_ar: 'الضحى', name_en: 'Ad-Duha', revelation_type: 'Meccan', verse_count: 11 },
  { id: 94, name_ar: 'الشرح', name_en: 'Ash-Sharh', revelation_type: 'Meccan', verse_count: 8 },
  { id: 95, name_ar: 'التين', name_en: 'At-Tin', revelation_type: 'Meccan', verse_count: 8 },
  { id: 96, name_ar: 'العلق', name_en: 'Al-Alaq', revelation_type: 'Meccan', verse_count: 19 },
  { id: 97, name_ar: 'القدر', name_en: 'Al-Qadr', revelation_type: 'Meccan', verse_count: 5 },
  { id: 98, name_ar: 'البينة', name_en: 'Al-Bayyinah', revelation_type: 'Medinan', verse_count: 8 },
  {
    id: 99,
    name_ar: 'الزلزلة',
    name_en: 'Az-Zalzalah',
    revelation_type: 'Medinan',
    verse_count: 8,
  },
  {
    id: 100,
    name_ar: 'العاديات',
    name_en: 'Al-Adiyat',
    revelation_type: 'Meccan',
    verse_count: 11,
  },
  { id: 101, name_ar: 'القارعة', name_en: 'Al-Qariah', revelation_type: 'Meccan', verse_count: 11 },
  {
    id: 102,
    name_ar: 'التكاثر',
    name_en: 'At-Takathur',
    revelation_type: 'Meccan',
    verse_count: 8,
  },
  { id: 103, name_ar: 'العصر', name_en: 'Al-Asr', revelation_type: 'Meccan', verse_count: 3 },
  { id: 104, name_ar: 'الهمزة', name_en: 'Al-Humazah', revelation_type: 'Meccan', verse_count: 9 },
  { id: 105, name_ar: 'الفيل', name_en: 'Al-Fil', revelation_type: 'Meccan', verse_count: 5 },
  { id: 106, name_ar: 'قريش', name_en: 'Quraysh', revelation_type: 'Meccan', verse_count: 4 },
  { id: 107, name_ar: 'الماعون', name_en: 'Al-Maun', revelation_type: 'Meccan', verse_count: 7 },
  { id: 108, name_ar: 'الكوثر', name_en: 'Al-Kawthar', revelation_type: 'Meccan', verse_count: 3 },
  {
    id: 109,
    name_ar: 'الكافرون',
    name_en: 'Al-Kafirun',
    revelation_type: 'Meccan',
    verse_count: 6,
  },
  { id: 110, name_ar: 'النصر', name_en: 'An-Nasr', revelation_type: 'Medinan', verse_count: 3 },
  { id: 111, name_ar: 'المسد', name_en: 'Al-Masad', revelation_type: 'Meccan', verse_count: 5 },
  { id: 112, name_ar: 'الإخلاص', name_en: 'Al-Ikhlas', revelation_type: 'Meccan', verse_count: 4 },
  { id: 113, name_ar: 'الفلق', name_en: 'Al-Falaq', revelation_type: 'Meccan', verse_count: 5 },
  { id: 114, name_ar: 'الناس', name_en: 'An-Nas', revelation_type: 'Meccan', verse_count: 6 },
];

/**
 * Fills the surahs table when it is empty.
 * @param {{getQuery: Function, runQuery: Function}} db - the query helpers of db.js, which calls
 *   this while it opens the database (so this file cannot import them)
 */
async function seedSurahs({ getQuery, runQuery }) {
  log('Seeding surahs...');
  try {
    const { count } = await getQuery('SELECT COUNT(*) as count FROM surahs');
    if (count > 0) {
      log('Surahs already exist, skipping...');
      return;
    }

    for (const surah of surahs) {
      const sql = `INSERT INTO surahs (id, name_ar, name_en, revelation_type, verse_count) VALUES (?, ?, ?, ?, ?)`;
      await runQuery(sql, [
        surah.id,
        surah.name_ar,
        surah.name_en,
        surah.revelation_type,
        surah.verse_count,
      ]);
    }
    log(`Successfully seeded ${surahs.length} surahs`);
  } catch (error) {
    logError('Error seeding surahs:', error);
    throw error;
  }
}

/**
 * Fills the hizbs table (1 to 60) when it is empty.
 * @param {{getQuery: Function, runQuery: Function}} db - see seedSurahs
 */
async function seedHizbs({ getQuery, runQuery }) {
  log('Seeding hizbs...');
  try {
    const { count } = await getQuery('SELECT COUNT(*) as count FROM hizbs');
    if (count > 0) {
      log('Hizbs already exist, skipping...');
      return;
    }

    for (let i = 1; i <= 60; i++) {
      const sql = `INSERT INTO hizbs (id, hizb_number) VALUES (?, ?)`;
      await runQuery(sql, [i, i]);
    }
    log('Successfully seeded 60 hizbs');
  } catch (error) {
    logError('Error seeding hizbs:', error);
    throw error;
  }
}

module.exports = { seedSurahs, seedHizbs };
