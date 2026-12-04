// Nutrition info
import { requireAdmin } from '../core/auth.js';
import { mountSidebar } from '../components/sidebar.js';

requireAdmin();
mountSidebar('nutrition-info',{admin:true});
