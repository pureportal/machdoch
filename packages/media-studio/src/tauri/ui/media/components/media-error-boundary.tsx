import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "../../components/ui/button";

interface MediaErrorBoundaryProps {
  children: ReactNode;
  className: string;
  resetKey?: string;
}

interface MediaErrorBoundaryState {
  failed: boolean;
}

export class MediaErrorBoundary extends Component<
  MediaErrorBoundaryProps,
  MediaErrorBoundaryState
> {
  override state: MediaErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): MediaErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      "Media Studio could not be displayed",
      error,
      info.componentStack,
    );
  }

  override componentDidUpdate(previous: MediaErrorBoundaryProps): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }

  override render(): ReactNode {
    return (
      <div className={this.props.className}>
        {this.state.failed ? (
          <div
            role="alert"
            className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-slate-300"
          >
            This view could not be displayed.
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => this.setState({ failed: false })}
            >
              Reload
            </Button>
          </div>
        ) : (
          this.props.children
        )}
      </div>
    );
  }
}
