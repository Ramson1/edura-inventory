// electron/config.js — EDURA Inventory online sync target.
// The Supabase anon key is a public browser-equivalent key; access is governed
// by the same permissive RLS policies used by the admin portal.
module.exports = {
  SCHOOL_NAME: "EDURA",
  SUPABASE_URL: "https://lppvrvtifbnwjbmqpmac.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxwcHZydnRpZmJud2pibXFwbWFjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MzEyODcwNTUsImV4cCI6MjA0Njg2MzA1NX0.AXt1wG8T9t5SpN3eoDHss_5U1CPqAS-PIaZ-4lyn-FU",
  ITEMS_TABLE: "edura_inventory_items",
  MOVEMENTS_TABLE: "edura_inventory_movements",
  PURCHASES_TABLE: "edura_resource_purchases",
};
