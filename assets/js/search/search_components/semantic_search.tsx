import React, {
  Dispatch,
  ReactNode,
  SetStateAction,
  useEffect,
  useState,
} from "react";

const PAGE_START = 0;
const PAGE_SIZE = 20;
const ELASTIC_MAX_SIZE = 10000;

type FacetDataType = {
  type: string;
  label: string;
  label_de: string;
};

const FacetMetaData = [
  {
    type: "analysis_unit",
    label: "Analysis Unit",
    label_de: "Analyseeinheit",
  },
  {
    type: "conceptual_dataset",
    label: "Conceptual Dataset",
    label_de: "Konzeptioneller Datensatz",
  },
];

// TODO: Refactor, tidy up a bit

// TODO: Get this out of this structure.
// This is a leftover from when the request was not a boolean request for multiple facets
type FacetFilter = {
  terms: Record<string, string[]>;
};

export function SemanticVariableSearch({ language }: { language: string }) {
  const [results, setResults] = useState<Array<ReactNode>>([<li key={1} />]);
  const [facets, setFacets] = useState<Array<ReactNode>>([<div key={1} />]);
  const [facetSearch, setFacetSearch] = useState<any>({ terms: {} });
  const [searching, setSearching] = useState<boolean>(false);
  useEffect(() => {
    getFacets(language, setFacets, setFacetSearch);
  }, [results, language]);
  return (
    <div className="search-interface">
      <SearchBox
        language={language}
        facetSearch={facetSearch}
        setResult={setResults}
        setSearching={setSearching}
      />
      <div className={`loading-spinner ${searching ? "" : "hidden"}`}>
        <div className="spinner-border" role="status">
          <span className="sr-only">Loading...</span>
        </div>
      </div>
      <ContentBox results={results} facets={facets} />
    </div>
  );
}

function SearchBox({
  language,
  facetSearch,
  setResult,
  setSearching,
}: {
  language: string;
  facetSearch: FacetFilter;
  setResult: any;
  setSearching: any;
}) {
  return (
    <div className="sui-layout-header">
      <div className="sui-search-box">
        <input
          className="sui-search-box__text-input"
          id="search-input-field"
          placeholder={language == "en" ? "Search" : "Suche"}
          onKeyDown={(event) => {
            if (event.key != "Enter") {
              return;
            }
            setSearching(true);
            search(facetSearch, setResult, setSearching, language);
          }}
        ></input>
        <input
          data-transaction-name="search submit"
          type="submit"
          id="search-submit-button"
          className="button sui-search-box__submit"
          value="Search"
          onClick={() => {
            setSearching(true);
            search(facetSearch, setResult, setSearching, language);
          }}
        />
      </div>
    </div>
  );
}

type FacetData = {
  count: number;
  label: string;
  label_de: string;
  type: string;
};

async function getFacetContainer(facetType: FacetDataType) {
  const response = await fetch("/elastic/variables/_search", {
    method: "POST",
    body: JSON.stringify({
      size: 0,
      aggs: {
        [facetType.type]: {
          composite: {
            size: 100,
            sources: [
              {
                label: {
                  terms: {
                    field: `${facetType.type}.label`,
                  },
                },
              },
              {
                label_de: {
                  terms: {
                    field: `${facetType.type}.label_de`,
                  },
                },
              },
            ],
          },
        },
      },
    }),
    headers: {
      "Content-type": "application/json; charset=UTF-8",
    },
  });

  const content = await response.json();
  const output: Array<FacetData> = [];
  for (const bucket of content?.aggregations?.[facetType.type]?.buckets) {
    output.push({
      count: bucket.doc_count,
      label: bucket.key.label,
      label_de: bucket.key.label_de,
      type: facetType.type,
    });
  }
  return output;
}

async function getFacets(
  language: string,
  setFacets: Dispatch<SetStateAction<Array<ReactNode>>>,
  setFacetSearch: Dispatch<SetStateAction<FacetFilter>>,
) {
  const searchParams = new URLSearchParams(window.location.search);
  const facets: ReactNode[] = [];
  let index = 0;
  for (const facet of FacetMetaData) {
    const facetData = await getFacetContainer(facet);
    const facetValues: ReactNode[] = [];
    facetData.forEach((unit, index) => {
      const checked = searchParams.getAll(unit.type).includes(unit.label);
      facetValues.push(
        constructFacetItem(language, unit, index, checked, setFacetSearch),
      );
    });
    facets.push(facetContainer(language, facetValues, index, facet));
    index = index + 1;
  }
  setFacets(facets);
}

function updateFacetSearch(
  facetData: FacetData,
  setFacetSearch: Dispatch<SetStateAction<FacetFilter>>,
  checked: boolean,
) {
  if (!checked) {
    setFacetSearch((current) => {
      return searchAndRemoveFacet(facetData, current);
    });
  } else {
    setFacetSearch((current) => {
      return addFacet(facetData, current);
    });
  }
}

function searchAndRemoveFacet(
  facetData: FacetData,
  facetSetting: FacetFilter,
): FacetFilter {
  const facetKey = `${facetData.type}.label`;
  const filters: Array<string> = facetSetting.terms[facetKey];
  facetSetting.terms[facetKey] = filters.filter(
    (element) => element !== facetData.label,
  );
  if (facetSetting.terms[facetKey].length === 0) {
    delete facetSetting.terms[facetKey];
  }
  updateURL(facetData.type, facetData.label, true);
  return facetSetting;
}

function addFacet(
  facetData: FacetData,
  facetSetting: FacetFilter,
): FacetFilter {
  const facetKey = `${facetData.type}.label`;
  if (!(facetKey in facetSetting.terms)) {
    facetSetting.terms[facetKey] = [];
  }
  facetSetting.terms[facetKey].push(facetData.label);
  updateURL(facetData.type, facetData.label);
  return facetSetting;
}

function constructFacetItem(
  language: string,
  facetData: FacetData,
  key: number,
  checked: boolean,
  setFacetSearch: Dispatch<SetStateAction<FacetFilter>>,
): ReactNode {
  if (checked) {
    updateFacetSearch(facetData, setFacetSearch, checked);
  }
  return (
    <label
      htmlFor="example_facet_StudieSOEP-Core"
      className="sui-multi-checkbox-facet__option-label"
      key={key}
    >
      <div className="sui-multi-checkbox-facet__option-input-wrapper">
        <input
          data-transaction-name="facet - Studie"
          id="example_facet_StudieSOEP-Core"
          type="checkbox"
          defaultChecked={checked}
          onChange={(event) => {
            updateFacetSearch(facetData, setFacetSearch, event.target.checked);
            document.getElementById("search-submit-button")?.click();
          }}
          className="sui-multi-checkbox-facet__checkbox"
        ></input>
        <span className="sui-multi-checkbox-facet__input-text">
          {language === "de" ? facetData.label_de : facetData.label}
        </span>
      </div>
      <span className="sui-multi-checkbox-facet__option-count">
        {facetData.count}
      </span>
    </label>
  );
}

function facetContainer(
  language: string,
  facets: ReactNode[],
  key: number,
  facetType: FacetDataType,
) {
  return (
    <fieldset className="sui-facet" key={key}>
      <legend
        className="sui-facet__title"
        data-en={facetType.label}
        data-de={facetType.label_de}
      >
      {language === "de"? facetType.label_de : facetType.label}
      </legend>
      <div className="sui-multi-checkbox-facet">{facets}</div>
    </fieldset>
  );
}

function ContentBox({ results, facets }: { results: any; facets: any }) {
  return (
    <div className="sui-layout-body">
      <div className="sui-layout-body__inner">
        <div className="sui-layout-sidebar">{facets}</div>
        <div className="sui-layout-main">
          <ul className="sui-results-container" id="results-container">
            {results}
          </ul>
          <div className="sui-layout-main-footer"></div>
        </div>
      </div>
    </div>
  );
}

/**
 * Using string replace and split because
 * its easier to implement than something that uses substring indices.
 * Not using .replace() to <em>searchTerm</em> to avoid
 * using dangerouslySetHTML with user input.
 */
function emphasize(name: string, searchTerm: string) {
  const emphasizedName = name.replaceAll(searchTerm, `|${searchTerm}|`);
  return emphasizedName
    .split("|")
    .map((term, index) =>
      term === searchTerm ? (
        <em key={index}>{term}</em>
      ) : (
        <span key={index}>{term}</span>
      ),
    );
}

function RenderResults(
  searchResults: any,
  language: string,
  searchTerm: string,
) {
  if (!searchResults?.hits) {
    return [<li key={0} />];
  }
  const output: Array<any> = [];
  const currentLabel = language === "en" ? "label" : "label_de";
  for (const item of searchResults?.hits?.hits) {
    const metadata = item._source;
    output.push(
      <li className="sui-result" key={metadata.id}>
        <div className="sui-result__header">
          <h3>
            <i className="fa fa-chart-bar"></i>
            <a href={"/variable/" + metadata.id}>
              {emphasize(metadata.name, searchTerm)}:{" "}
              <span data-en={metadata.label} data-de={metadata.label_de}>
                {metadata[currentLabel]}
              </span>
            </a>
          </h3>
        </div>
        <div className="sui-result__body">
          <p>
            Study: {metadata.study.label} | Dataset: {metadata.dataset.name} |
            Dataset label:{" "}
            <span
              data-en={metadata.dataset.label}
              data-de={metadata.dataset.label_de}
            >
              {metadata.dataset[currentLabel]}
            </span>{" "}
            | Period:
            <span
              data-en={metadata.period.label}
              data-de={metadata.period.label_de}
            >
              {metadata.period[currentLabel]}
            </span>
          </p>
        </div>
      </li>,
    );
  }

  return output;
}

function updateURL(
  paramName: string,
  searchTerm: string,
  remove: boolean = false,
) {
  const urlParams = new URLSearchParams(window.location.search);
  const baseURL = window.location.origin + window.location.pathname;
  if (!searchTerm) {
    urlParams.delete(paramName);
    window.history.replaceState({}, "", baseURL + "?" + urlParams.toString());
    return;
  }
  if (remove) {
    urlParams.delete(paramName, searchTerm);
    window.history.replaceState({}, "", baseURL + "?" + urlParams.toString());
    return;
  }

  // So that different actions don't duplicate the same q or facet
  if (!urlParams.getAll(paramName).includes(searchTerm)) {
    urlParams.append(paramName, searchTerm);
  } else {
    urlParams.set(paramName, searchTerm);
  }
  window.history.replaceState({}, "", baseURL + "?" + urlParams.toString());
  return;
}

async function search(
  facetSearch: FacetFilter,
  setResult: Dispatch<SetStateAction<Array<ReactNode>>>,
  setSearching: Dispatch<SetStateAction<boolean>>,
  language: string,
) {
  const inputElement = document.getElementById(
    "search-input-field",
  ) as HTMLInputElement;

  const inputText = inputElement.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!inputText) {
    setSearching(false);
    return;
  }
  if (inputText.trim() === "") {
    updateURL("q", "");
    setResult([<></>]);
    return;
  }

  updateURL("q", inputText);

  const response = await fetch(
    `/api/search/variables_semantic/?q=${inputText}`,
    {
      method: "GET",
      headers: {
        "Content-type": "application/json; charset=UTF-8",
      },
    },
  );
  const embeddingService = await response.json();

  if("detail" in embeddingService){
    setResult([<></>]);
    window.alert(`Too many requests. ${embeddingService["detail"]}`)
    return;
  }

  const filterSearch: any = []
  for(const facetKey of Object.keys(facetSearch.terms)){
    filterSearch.push({terms: {[facetKey]: facetSearch.terms[facetKey]}})
  }

  const payload = {
    size: 20,
    knn: {
      field: "embedding",
      query_vector: embeddingService.embedding,
      k: 15,
      num_candidates: 100,
      filter: {bool: {filter: filterSearch}},
    },
  };

  if (Object.keys(facetSearch.terms).length === 0) {
    delete payload.knn.filter;
  }

  const searchResponse = await fetch(`/elastic/variables/_search`, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Content-type": "application/json; charset=UTF-8",
    },
  });
  setSearching(false);
  searchResponse.json().then((content: any) => {
    setResult(RenderResults(content, language, inputText));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const urlParams = new URLSearchParams(window.location.search);
  const urlSearch = urlParams.get("q");
  if (urlSearch) {
    const inputField = document.getElementById("search-input-field");
    inputField.setAttribute("value", urlSearch);
    const searchButton = document.getElementById("search-submit-button");
    searchButton.click();
  }
});
