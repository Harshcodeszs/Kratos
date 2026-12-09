// Users
import { requireAdmin } from '../core/auth.js';
import { mountSidebar } from '../components/sidebar.js';

requireAdmin();
mountSidebar('users',{admin:true});
