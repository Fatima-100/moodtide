import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';


// remove the data of the old in-browser database
try { localStorage.removeItem('moodtide_relational_db_v1'); } catch { /* storage not available */ }
createRoot(document.getElementById('root')!).render(<App />);
