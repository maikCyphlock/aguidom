//! Lee los estados que imprime TLC y los convierte a JSON.
//! Conjuntos y secuencias quedan como listas; registros y funciones, como objetos.
use serde_json::{Map, Value};

pub fn estado(linea: &str) -> Value {
    let mut l = Lector { resto: linea };
    let mut campos = Map::new();
    while l.toma("/\\") {
        let nombre = l.palabra();
        l.exige("=");
        campos.insert(nombre, l.valor());
    }
    assert!(l.resto.trim().is_empty(), "sobra texto: {}", l.resto);
    Value::Object(campos)
}

struct Lector<'a> {
    resto: &'a str,
}

impl Lector<'_> {
    fn toma(&mut self, s: &str) -> bool {
        self.resto = self.resto.trim_start();
        match self.resto.strip_prefix(s) {
            Some(r) => {
                self.resto = r;
                true
            }
            None => false,
        }
    }

    fn exige(&mut self, s: &str) {
        assert!(self.toma(s), "esperaba {s} en: {:.60}", self.resto);
    }

    fn palabra(&mut self) -> String {
        self.resto = self.resto.trim_start();
        let fin = self
            .resto
            .find(|c: char| !(c.is_alphanumeric() || c == '_' || c == '-'))
            .unwrap_or(self.resto.len());
        let (p, r) = self.resto.split_at(fin);
        self.resto = r;
        p.to_string()
    }

    fn lista(&mut self, cierre: &str) -> Value {
        let mut v = vec![];
        while !self.toma(cierre) {
            v.push(self.valor());
            self.toma(",");
        }
        Value::Array(v)
    }

    fn valor(&mut self) -> Value {
        if self.toma("<<") {
            return self.lista(">>");
        }
        if self.toma("{") {
            return self.lista("}");
        }
        if self.toma("[") {
            let mut m = Map::new();
            while !self.toma("]") {
                let k = self.palabra();
                self.exige("|->");
                m.insert(k, self.valor());
                self.toma(",");
            }
            return Value::Object(m);
        }
        if self.toma("\"") {
            let (s, r) = self.resto.split_once('"').expect("texto sin cerrar");
            self.resto = r;
            return s.into();
        }
        match self.palabra().as_str() {
            "TRUE" => true.into(),
            "FALSE" => false.into(),
            n => n.parse::<i64>().unwrap_or_else(|_| panic!("valor desconocido: {n}")).into(),
        }
    }
}
