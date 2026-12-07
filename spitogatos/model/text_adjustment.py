"""Regularised text correction with a price-blind vocabulary."""
import re

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge

from features import clean


def words(value):
    text = re.sub(r"(?:https?://|www\.)\S+|\S+@\S+|\b\S*\d\S*\b", " ", clean(value))
    return " ".join(re.findall(r"\b[^\W\d_]{2,}\b",text))


class TextAdjustment:
    def __init__(self):
        self.vectorizer=TfidfVectorizer(ngram_range=(1,2),min_df=5,max_features=18000,
                                        sublinear_tf=True,dtype=np.float64)
        self.regression=Ridge(alpha=2.0,solver="lsqr")

    def fit(self,text,residual):
        self.regression.fit(self.vectorizer.fit_transform(text),residual)
        return self

    def predict(self,text):
        return self.regression.predict(self.vectorizer.transform(text))
