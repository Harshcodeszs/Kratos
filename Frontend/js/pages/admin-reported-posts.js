// Reported posts
import { requireAdmin } from '../core/auth.js';
import { mountSidebar } from '../components/sidebar.js';

requireAdmin();
mountSidebar('reports',{admin:true});
