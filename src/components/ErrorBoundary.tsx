import { Component, type ErrorInfo, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CampusOS 页面渲染失败', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto max-w-lg space-y-4 px-5 py-12 text-slate-900">
        <h1 className="text-2xl font-bold">页面暂时无法显示</h1>
        <p role="alert">请重新打开首页，或重新加载应用以恢复页面。</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" autoFocus className="rounded-xl bg-indigo-700 px-4 py-2 font-semibold text-white"
            onClick={() => this.setState({ failed: false })}>
            返回首页
          </button>
          <button type="button" className="rounded-xl border border-slate-400 px-4 py-2 font-semibold"
            onClick={() => window.location.reload()}>
            重新加载应用
          </button>
        </div>
      </main>
    );
  }
}
