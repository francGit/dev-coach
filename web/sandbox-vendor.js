// Todo lo que el código del ejercicio puede usar dentro del sandbox (sandbox.html), como globales.
import React from "react";
import * as ReactDOMClient from "react-dom/client";
import * as RTK from "@reduxjs/toolkit";
import * as ReactRedux from "react-redux";
import * as RTL from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { transform } from "sucrase";
import { parse } from "acorn";
import { simple } from "acorn-walk";

// un bucle infinito congelaría el sandbox para siempre: cada bucle comprueba un tiempo límite (__guard)
function guardLoops(code) {
  const ins = [];
  const at = (node) => {
    const b = node.body;
    if (b.type === "BlockStatement") ins.push([b.start + 1, "__guard();"]);
    else { ins.push([b.start, "{__guard();"]); ins.push([b.end, "}"]); }
  };
  simple(parse(code, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true }),
    { ForStatement: at, ForInStatement: at, ForOfStatement: at, WhileStatement: at, DoWhileStatement: at });
  ins.sort((a, b) => b[0] - a[0]);
  for (const [i, s] of ins) code = code.slice(0, i) + s + code.slice(i);
  return code;
}

// userEvent sin pausa entre teclas: el iframe está oculto y Chrome retrasa sus temporizadores (≈1 s cada uno),
// así que con la pausa por defecto un type() de 10 letras superaba el límite de 3 s por test
const fast = (o) => userEvent.setup({ delay: null, ...o });
const ue = { ...userEvent, setup: fast };
for (const k of ["click", "dblClick", "tripleClick", "type", "keyboard", "clear", "selectOptions", "deselectOptions", "upload", "hover", "unhover", "tab", "paste", "pointer"])
  ue[k] = (...a) => fast()[k](...a);

Object.assign(globalThis, {
  React, ReactDOMClient, RTK, ReactRedux, userEvent: ue, transformCode: transform, guardLoops,
  // atajos para no tener que escribir imports
  ...Object.fromEntries(["useState", "useEffect", "useMemo", "useCallback", "useRef", "useReducer", "useContext", "createContext", "memo", "forwardRef", "Fragment", "lazy", "Suspense"].map((k) => [k, React[k]])),
  ...Object.fromEntries(["configureStore", "createSlice", "createAsyncThunk", "createSelector", "combineReducers", "nanoid"].map((k) => [k, RTK[k]])),
  ...Object.fromEntries(["Provider", "useSelector", "useDispatch"].map((k) => [k, ReactRedux[k]])),
  ...Object.fromEntries(["render", "screen", "fireEvent", "waitFor", "within", "act", "cleanup"].map((k) => [k, RTL[k]])),
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
