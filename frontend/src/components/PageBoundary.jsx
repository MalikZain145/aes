import { Component } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

/**
 * Keeps the app shell alive if one page throws while rendering: the sidebar and
 * top bar stay usable and the page shows a short message with a retry button.
 */
export default class PageBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Page error:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card page-crash">
        <span className="page-crash-ic"><AlertTriangle size={24} /></span>
        <h2 className="font-display">This page couldn’t be shown</h2>
        <p>Something went wrong while loading it. Your data is safe. Try again, or open another page from the menu.</p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>
          <RotateCcw size={16} /> Reload page
        </button>
      </div>
    );
  }
}
