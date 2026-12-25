/**
 * @fileoverview The settings as stored in the database, over their defaults. No IPC here: other
 * services read settings from this module, never from handlers/settingsHandlers.js.
 */

const db = require('../../db/db');

const defaultSettings = {
  national_association_name: 'الرابطة الوطنية للقرآن الكريم',
  regional_association_name: '',
  local_branch_name: '',
  national_logo_path: 'assets/logos/icon.png',
  regional_local_logo_path: '',
  backup_path: '',
  backup_enabled: false,
  backup_frequency: 'daily',
  president_full_name: '',

  backup_reminder_enabled: true,
  backup_reminder_frequency_days: 7,
  backup_time: '02:00',
  annual_fee: 0,
  standard_monthly_fee: 0,
  auto_charge_generation_enabled: true,
  academic_year_start_month: 9,
  charge_generation_day: 25,
  association_transfer_key: '',
};

// Settings that are text even when they look like a number: a transfer key such as «22123456»
// must stay the text that was typed («00123456» would even lose its zeros).
const TEXT_SETTINGS = new Set(
  Object.keys(defaultSettings).filter((key) => typeof defaultSettings[key] === 'string'),
);

const internalGetSettingsHandler = async () => {
  const results = await db.allQuery('SELECT key, value FROM settings');
  const dbSettings = results.reduce((acc, { key, value }) => {
    // Convert snake_case keys to camelCase for compatibility
    let camelKey = key;
    if (key === 'adult_age_threshold') {
      camelKey = 'adultAgeThreshold';
    }

    if (TEXT_SETTINGS.has(key)) {
      acc[camelKey] = value;
    } else if (value === 'true') {
      acc[camelKey] = true;
    } else if (value === 'false') {
      acc[camelKey] = false;
    } else if (
      !Number.isNaN(Number(value)) &&
      value !== null &&
      value !== undefined &&
      value.trim() !== ''
    ) {
      acc[camelKey] = Number(value);
    } else {
      acc[camelKey] = value;
    }
    return acc;
  }, {});

  const settings = { ...defaultSettings, ...dbSettings };
  return { success: true, settings };
};

module.exports = {
  defaultSettings,
  internalGetSettingsHandler,
};
