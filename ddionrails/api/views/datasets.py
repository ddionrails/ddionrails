# -*- coding: utf-8 -*-

"""Views for ddionrails.api app"""

from typing import Any, Dict, cast

from django.db.models import CharField, Q, QuerySet
from django.db.models.expressions import Value
from django.http.response import Http404
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.cache import cache_page
from drf_spectacular.utils import OpenApiParameter, extend_schema
from elasticsearch import Elasticsearch
from elasticsearch.dsl import Search
from huggingface_hub.errors import LocalEntryNotFoundError
from rest_framework import viewsets
from rest_framework.exceptions import NotAcceptable, PermissionDenied
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle
from rest_framework.views import APIView
from sentence_transformers import SentenceTransformer

from config.settings.base import ELASTICSEARCH_FULL_HOST
from ddionrails.api.serializers import (
    DatasetSerializer,
    RelatedVariableSerializer,
    StatisticsVariableSerializer,
    VariableLabelsSerializer,
    VariableSerializer,
)
from ddionrails.api.views.parameters_definition import (
    CONCEPT_PARAMETER,
    DATASET_PARAMETER,
    PAGINATE_PARAMETER,
    STUDY_PARAMETER,
    TOPIC_PARAMETER,
)
from ddionrails.concepts.models import Concept, Topic
from ddionrails.data.models.dataset import Dataset
from ddionrails.data.models.transformation import Transformation
from ddionrails.data.models.variable import Variable
from ddionrails.studies.models import Study


class EmbeddingService:

    model = None


    @classmethod
    def init_model(cls) -> SentenceTransformer:
       if cls.model is None:
            try:
                cls.model = SentenceTransformer(
                        "intfloat/multilingual-e5-large-instruct",
                        cache_folder="/var/model_cache/",
                        local_files_only=True
                        )
            except (LocalEntryNotFoundError, IOError):
                cls.model = SentenceTransformer(
                        "intfloat/multilingual-e5-large-instruct",
                        cache_folder="/var/model_cache/",
                        local_files_only=False
                        )
       return cls.model

    @classmethod
    def embed(cls, content):
        model = cls.init_model()
        return model.encode(content, normalize_embeddings=True).tolist()




@method_decorator(cache_page(60 * 2), name="dispatch")
class VariableSemanticSearch(APIView):
    permission_classes = []
    throttle_classes = [AnonRateThrottle, UserRateThrottle]


    def get(self, request):

        client = Elasticsearch(ELASTICSEARCH_FULL_HOST)
        query = (
            "Instruct: Retrieve the most relevant survey variables, given the following german or english query for a survey variable."
            f"Query: {request.query_params['q']}"
        )

        vector = EmbeddingService.embed(query)

        return Response({"embedding": vector})
        search = (
            Search()
            .using(client)
            .index("variables")
            .knn(
                field="embedding",
                query_vector=vector,
                k=20,
                num_candidates=200,
            )
        )

        response = search.execute()
        return Response(response.to_dict())


@extend_schema(
    parameters=[
        STUDY_PARAMETER,
        PAGINATE_PARAMETER,
        DATASET_PARAMETER,
        TOPIC_PARAMETER,
        CONCEPT_PARAMETER,
    ]
)
class VariableViewSet(viewsets.ModelViewSet):  # pylint: disable=too-many-ancestors
    """List metadata about all variables."""

    http_method_names = ["get"]
    serializer_class = VariableSerializer

    def retrieve(self, request, *args, **kwargs):
        output = self.get_serializer(Variable.objects.get(id=kwargs["pk"]))
        return Response(output.data)

    @method_decorator(cache_page(60 * 2))
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return super().list(request, *args, **kwargs)

    def get_queryset(self) -> QuerySet[Variable]:
        if self.action == "retrieve":
            return Variable.objects.all()
        topic = self.request.query_params.get("topic", None)
        concept = self.request.query_params.get("concept", None)
        study = self.request.query_params.get("study", None)
        dataset = self.request.query_params.get("dataset", None)
        if dataset is None and topic is None and concept is None:
            raise PermissionDenied()
        statistics_data = self.request.query_params.get("statistics", False)

        paginate = self.request.query_params.get("paginate", "False")
        if paginate == "False":
            self.pagination_class = None

        queryset_filter: Dict[str, Any] = {}
        if topic and concept:
            raise NotAcceptable(
                detail="Concept and topic are mutually exclusive parameters."
            )

        if concept:
            concept_object = get_object_or_404(Concept, name=concept)
            queryset_filter["concept"] = concept_object

        if study:
            study_object = get_object_or_404(Study, name=study)
            queryset_filter["dataset__study"] = study_object

            if topic:
                topic_object: Topic = get_object_or_404(
                    Topic, name=topic, study__name=study
                )
                queryset_filter["concept__in"] = Concept.objects.filter(
                    topics__in=topic_object.get_topic_tree_leafs()
                )
            if dataset:
                dataset_object: Dataset = get_object_or_404(
                    Dataset, name=dataset, study__name=study
                )
                queryset_filter["dataset"] = dataset_object
        elif topic or dataset:
            raise NotAcceptable(
                detail=(
                    "Topic and Dataset parameter requires "
                    "study parameter to be present as well."
                )
            )

        if statistics_data:
            self.serializer_class = StatisticsVariableSerializer
            queryset_filter["statistics_flag"] = True
            return (
                Variable.objects.filter(**queryset_filter)
                .select_related("dataset", "dataset__study", "concept")
                .prefetch_related("concept__topics")
                .distinct()
            )

        return (
            Variable.objects.filter(**queryset_filter)
            .select_related("dataset", "dataset__study", "dataset__period")
            .distinct()
        )


@extend_schema(exclude=True)
class VariableLabelsViewSet(viewsets.ModelViewSet):  # pylint: disable=too-many-ancestors
    """List label metadata about all variables."""

    http_method_names = ["get"]

    queryset = Variable.objects.none()

    serializer_class = VariableLabelsSerializer

    def get_queryset(self) -> QuerySet[Variable]:
        variable_id = self.kwargs.get("pk", None)
        if variable_id:
            return Variable.objects.filter(id=variable_id)

        variable_id = self.request.query_params.get("variable_id", None)
        study = self.request.query_params.get("study", None)
        concept = self.request.query_params.get("concept", None)

        if variable_id:
            return Variable.objects.filter(id=variable_id)

        if concept is None:
            raise Http404

        query = {"concept__name": concept}
        if study:
            query["study__name"] = study

        return Variable.objects.filter(**query).select_related("period")


@extend_schema(
    parameters=[
        OpenApiParameter(
            name="variable_id",
            type=str,
            location=OpenApiParameter.QUERY,
            description="Internal ID of the requested variable. Will be ignored if parameter variable, dataset and study are set.",
        ),
        OpenApiParameter(
            name="variable",
            type=str,
            location=OpenApiParameter.QUERY,
            description="Name of the requested variable. Needs dataset and study to be set.",
        ),
        OpenApiParameter(
            name="dataset",
            type=str,
            location=OpenApiParameter.QUERY,
            description="Name of the dataset containing the variable. Needs variable and study to be set.",
        ),
        OpenApiParameter(
            name="study",
            type=str,
            location=OpenApiParameter.QUERY,
            description="Name of the study containing the variable. Needs variable and dataset to be set.",
        ),
    ]
)
class RelatedVariableViewSet(
    viewsets.ReadOnlyModelViewSet
):  # pylint: disable=too-many-ancestors
    """List all variables related to a variable."""

    queryset = Variable.objects.none()

    serializer_class = RelatedVariableSerializer

    @extend_schema(exclude=True)
    def retrieve(self, request, *args, **kwargs):
        return super().retrieve(request, *args, **kwargs)

    @method_decorator(cache_page(60 * 60))
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return super().list(request, *args, **kwargs)

    # This does not actually return QuerySet[Variable] but QuerySet[dict[str, Any]]
    # because annotation and values methods are used.
    # Django RestFramework does however handle dict even though it types
    # itself to only accept a model instance.
    # This might change so if this breaks this might be the reason.
    def get_queryset(self) -> QuerySet[Variable]:
        variable_name = self.request.query_params.get("variable", None)
        variable_id = self.request.query_params.get("variable_id", None)
        dataset_name = self.request.query_params.get("dataset", None)
        study_name = self.request.query_params.get("study", None)
        variable = None
        if variable_id:
            variable = Variable.objects.get(id=variable_id)
        if variable_name and dataset_name and study_name:
            variable = Variable.objects.get(
                name=variable_name,
                dataset__name=dataset_name,
                dataset__study__name=study_name,
            )
        if not variable:
            raise Http404

        input_variables_query = (
            Variable.objects.filter(target_variables__target=variable).annotate(
                relation=Value("input_variable", output_field=CharField())
            )
        ).values(
            "id",
            "name",
            "label",
            "label_de",
            "dataset__name",
            "dataset_id",
            "relation",
            "period__name",
        )

        output_variables_query = (
            Variable.objects.filter(origin_variables__origin=variable).annotate(
                relation=Value("output_variable", output_field=CharField())
            )
        ).values(
            "id",
            "name",
            "label",
            "label_de",
            "dataset__name",
            "dataset_id",
            "relation",
            "period__name",
        )

        long_variable = Variable.objects.filter(
            (
                Q(origin_variables__origin__id=variable.id)
                | Q(target_variables__target__id=variable.id)
            )
            & Q(period__name="0")
        ).first()

        if long_variable is None:
            return cast(
                QuerySet[Variable],
                input_variables_query.union(output_variables_query, all=True),
            )

        siblings_query = (
            (
                Variable.objects.filter(
                    (
                        Q(target_variables__target=long_variable)
                        | Q(origin_variables__origin=long_variable)
                    )
                    & ~Q(period__name="0")
                    & ~Q(id=variable.id)
                )
                .exclude(id__in=output_variables_query.values("id"))
                .exclude(id__in=input_variables_query.values("id"))
                .annotate(relation=Value("sibling_variable", output_field=CharField()))
            )
            .values(
                "id",
                "name",
                "label",
                "label_de",
                "dataset__name",
                "dataset_id",
                "relation",
                "period__name",
            )
            .distinct()
        )

        return cast(
            QuerySet[Variable],
            input_variables_query.union(output_variables_query, all=True).union(
                siblings_query, all=True
            ),
        )


@extend_schema(parameters=[STUDY_PARAMETER, PAGINATE_PARAMETER])
class DatasetViewSet(viewsets.ModelViewSet):  # pylint: disable=too-many-ancestors
    """List metadata about all datasets."""

    serializer_class = DatasetSerializer
    http_method_names = ["get"]

    def retrieve(self, request, *args, **kwargs):
        output = self.get_serializer(Dataset.objects.get(id=kwargs["pk"]))
        return Response(output.data)

    @method_decorator(cache_page(60 * 60 * 2, cache="dataset_api"))
    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return super().list(request, *args, **kwargs)

    def get_queryset(self) -> QuerySet[Dataset]:
        datasets: QuerySet[Dataset]  # To help mypy recognize return type
        _filter = {}
        if study_name := self.request.query_params.get("study", None):
            _filter["study__name"] = study_name

        paginate = self.request.query_params.get("paginate", "True")
        if paginate == "False":
            self.pagination_class = None

        datasets = (
            Dataset.objects.filter(**_filter)
            .select_related("period", "study", "analysis_unit", "conceptual_dataset")
            .prefetch_related("attachments")
        )

        return datasets
