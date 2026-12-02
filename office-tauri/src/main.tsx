import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./app.css";

/** 화면을 그리다 에러가 나면 하얀 화면 대신 무엇이 잘못됐는지 보여 준다 */
class Catch extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <b>화면을 그리다 문제가 생겼어요</b>
        <pre>{`${error.message}\n\n${error.stack ?? ""}`}</pre>
        <button type="button" className="btn" onClick={() => location.reload()}>
          다시 열기
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Catch>
      <App />
    </Catch>
  </React.StrictMode>,
);
