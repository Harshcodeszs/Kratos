// Admin supplements
import { requireAdmin } from '../core/auth.js';
import { mountSidebar } from '../components/sidebar.js';

requireAdmin();
mountSidebar('supplements',{admin:true});
